import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import bcrypt from 'bcryptjs';
import { getSupabaseAdmin } from './supabaseAdmin.js';

export type UserRole = 'cocina' | 'supervisor' | 'cliente';

export interface SessionPayload {
  sub: string;
  role: UserRole;
  nombre: string;
  iat: number;
  exp: number;
}

export interface ApiRequest extends IncomingMessage {
  query?: Record<string, string | string[] | undefined>;
  body?: unknown;
}

export interface ApiResponse extends ServerResponse {
  status: (code: number) => ApiResponse;
  json: (data: unknown) => void;
}

const SESSION_COOKIE_NAME = 'sazon_session';
const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 hours
const SCRYPT_KEYLEN = 64;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };

// Fallback in-memory rate limit store if DB rate-limit table is temporarily unreachable
const memoryRateLimits = new Map<
  string,
  { hits: number; windowStart: number; lockedUntil: number }
>();

function getSessionSecret(): string {
  const secret = (process.env.SESSION_SECRET || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  if (!secret || secret.length < 32) {
    throw new Error('SESSION_SECRET_MISSING');
  }
  return secret;
}

function getAllowedOrigins(req: ApiRequest): Set<string> {
  const allowed = new Set<string>(['https://sistema-sazon.vercel.app']);

  const extra = process.env.ALLOWED_ORIGIN;
  if (extra) {
    extra
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((origin) => allowed.add(origin));
  }

  if (process.env.VERCEL_URL) {
    allowed.add(`https://${process.env.VERCEL_URL}`);
  }

  const host = req.headers.host;
  if (host && (host.startsWith('localhost:') || host.startsWith('127.0.0.1:'))) {
    allowed.add(`http://${host}`);
    allowed.add(`https://${host}`);
  }

  return allowed;
}

export function applySecurityHeaders(req: ApiRequest, res: ApiResponse): boolean {
  const origin = req.headers.origin;
  const allowedOrigins = getAllowedOrigins(req);

  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader(
    'Strict-Transport-Security',
    'max-age=63072000; includeSubDomains; preload'
  );
  res.setHeader('Vary', 'Origin');

  if (origin) {
    if (!allowedOrigins.has(origin)) {
      res.status(403).json({ error: 'Origen no autorizado.' });
      return false;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, X-Sazon-Client'
    );
  }

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return false;
  }

  return true;
}

export function verifyCsrf(req: ApiRequest, res: ApiResponse): boolean {
  const customHeader = req.headers['x-sazon-client'];
  if (customHeader !== 'web') {
    res.status(403).json({ error: 'Solicitud bloqueada por protección CSRF.' });
    return false;
  }

  const allowedOrigins = getAllowedOrigins(req);
  const origin = req.headers.origin;
  const referer = req.headers.referer;

  if (origin) {
    if (!allowedOrigins.has(origin)) {
      res.status(403).json({ error: 'Origen de solicitud no permitido.' });
      return false;
    }
    return true;
  }

  if (referer) {
    try {
      const refOrigin = new URL(referer).origin;
      if (!allowedOrigins.has(refOrigin)) {
        res.status(403).json({ error: 'Referente de solicitud no permitido.' });
        return false;
      }
      return true;
    } catch {
      res.status(403).json({ error: 'Referente de solicitud inválido.' });
      return false;
    }
  }

  // Require Origin or Referer for browser state-changing requests
  res.status(403).json({ error: 'Encabezado de origen requerido.' });
  return false;
}

export function getClientIp(req: ApiRequest): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim().slice(0, 64);
  }
  const realIp = req.headers['x-real-ip'];
  if (typeof realIp === 'string' && realIp.length > 0) {
    return realIp.trim().slice(0, 64);
  }
  return (req.socket?.remoteAddress || 'unknown').slice(0, 64);
}

function parseCookies(req: ApiRequest): Record<string, string> {
  const raw = req.headers.cookie;
  const result: Record<string, string> = {};
  if (!raw) return result;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) {
      result[key] = decodeURIComponent(val);
    }
  }
  return result;
}

function signToken(payload: SessionPayload): string {
  const secret = getSessionSecret();
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', secret)
    .update(body)
    .digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token: string): SessionPayload | null {
  try {
    const secret = getSessionSecret();
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [body, sig] = parts;
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(body)
      .digest('base64url');

    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expectedSig, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }

    const parsed = JSON.parse(
      Buffer.from(body, 'base64url').toString('utf8')
    ) as SessionPayload;

    if (
      !parsed ||
      typeof parsed.sub !== 'string' ||
      typeof parsed.nombre !== 'string' ||
      (parsed.role !== 'supervisor' &&
        parsed.role !== 'cocina' &&
        parsed.role !== 'cliente') ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }

    if (Date.now() / 1000 > parsed.exp) {
      return null;
    }

    return parsed;
  } catch {
    return null;
  }
}

export function setSessionCookie(
  req: ApiRequest,
  res: ApiResponse,
  session: Omit<SessionPayload, 'iat' | 'exp'>
): void {
  const now = Math.floor(Date.now() / 1000);
  const token = signToken({
    ...session,
    iat: now,
    exp: now + SESSION_TTL_SECONDS,
  });

  const host = req.headers.host || '';
  const isLocalHttp =
    host.startsWith('localhost:') || host.startsWith('127.0.0.1:');

  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    `Max-Age=${SESSION_TTL_SECONDS}`,
  ];

  if (!isLocalHttp) {
    parts.push('Secure');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: ApiRequest, res: ApiResponse): void {
  const host = req.headers.host || '';
  const isLocalHttp =
    host.startsWith('localhost:') || host.startsWith('127.0.0.1:');

  const parts = [
    `${SESSION_COOKIE_NAME}=`,
    'HttpOnly',
    'SameSite=Strict',
    'Path=/',
    'Max-Age=0',
  ];

  if (!isLocalHttp) {
    parts.push('Secure');
  }

  res.setHeader('Set-Cookie', parts.join('; '));
}

export function getSession(req: ApiRequest): SessionPayload | null {
  const cookies = parseCookies(req);
  const token = cookies[SESSION_COOKIE_NAME];
  if (!token) return null;
  return verifyToken(token);
}

export function requireSession(
  req: ApiRequest,
  res: ApiResponse,
  allowedRoles?: UserRole[]
): SessionPayload | null {
  const session = getSession(req);
  if (!session) {
    res.status(401).json({ error: 'Sesión no válida o expirada. Inicie sesión nuevamente.' });
    return null;
  }
  if (allowedRoles && !allowedRoles.includes(session.role)) {
    res.status(403).json({ error: 'No tiene permisos para realizar esta acción.' });
    return null;
  }
  return session;
}

// =========================================================================
// PASSWORD HASHING (SCRYPT + BCRYPT MIGRATION SUPPORT)
// =========================================================================
export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto
    .scryptSync(plain, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS)
    .toString('hex');
  return `scrypt$${salt}$${derived}`;
}

export async function verifyPassword(
  plain: string,
  storedHash: string | null | undefined
): Promise<{ valid: boolean; needsUpgrade: boolean }> {
  if (!plain || !storedHash) {
    return { valid: false, needsUpgrade: false };
  }

  if (storedHash.startsWith('scrypt$')) {
    const parts = storedHash.split('$');
    if (parts.length !== 3) return { valid: false, needsUpgrade: false };
    const [, salt, hexHash] = parts;
    const derived = crypto.scryptSync(plain, salt, SCRYPT_KEYLEN, SCRYPT_PARAMS);
    const expected = Buffer.from(hexHash, 'hex');
    if (derived.length !== expected.length) {
      return { valid: false, needsUpgrade: false };
    }
    return {
      valid: crypto.timingSafeEqual(derived, expected),
      needsUpgrade: false,
    };
  }

  if (
    storedHash.startsWith('$2a$') ||
    storedHash.startsWith('$2b$') ||
    storedHash.startsWith('$2y$')
  ) {
    try {
      const matched = await bcrypt.compare(plain, storedHash);
      return { valid: matched, needsUpgrade: matched };
    } catch {
      return { valid: false, needsUpgrade: false };
    }
  }

  // Plaintext passwords are NOT accepted once security hardening is active
  return { valid: false, needsUpgrade: false };
}

// =========================================================================
// PERSISTENT RATE LIMITING & BRUTE-FORCE LOCKOUT
// =========================================================================
export async function checkRateLimit(
  rateKey: string,
  maxHits: number,
  windowSeconds: number,
  recordHit = true
): Promise<{ allowed: boolean; retryAfterSeconds: number }> {
  const nowMs = Date.now();
  const windowMs = windowSeconds * 1000;

  try {
    const admin = getSupabaseAdmin();
    const { data, error } = await admin
      .from('app_rate_limits')
      .select('hits, window_start, locked_until')
      .eq('rate_key', rateKey)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (data?.locked_until) {
      const lockedUntilMs = new Date(data.locked_until).getTime();
      if (lockedUntilMs > nowMs) {
        return {
          allowed: false,
          retryAfterSeconds: Math.ceil((lockedUntilMs - nowMs) / 1000),
        };
      }
    }

    const existingWindowMs = data?.window_start
      ? new Date(data.window_start).getTime()
      : 0;
    const withinWindow = existingWindowMs > 0 && nowMs - existingWindowMs < windowMs;
    const currentHits = withinWindow ? Number(data?.hits || 0) : 0;

    if (!recordHit) {
      if (currentHits >= maxHits) {
        const retryAfter = Math.max(
          1,
          Math.ceil((existingWindowMs + windowMs - nowMs) / 1000)
        );
        return { allowed: false, retryAfterSeconds: retryAfter };
      }
      return { allowed: true, retryAfterSeconds: 0 };
    }

    const nextHits = currentHits + 1;
    const nextWindowStart = withinWindow
      ? data!.window_start
      : new Date(nowMs).toISOString();
    const shouldLock = nextHits > maxHits;
    const lockedUntil = shouldLock
      ? new Date(nowMs + windowMs).toISOString()
      : null;

    await admin.from('app_rate_limits').upsert(
      [
        {
          rate_key: rateKey,
          hits: nextHits,
          window_start: nextWindowStart,
          locked_until: lockedUntil,
        },
      ],
      { onConflict: 'rate_key' }
    );

    if (shouldLock) {
      return { allowed: false, retryAfterSeconds: windowSeconds };
    }
    return { allowed: true, retryAfterSeconds: 0 };
  } catch {
    // Fallback to in-memory limiter if DB table is unavailable
    const entry = memoryRateLimits.get(rateKey);
    if (entry && entry.lockedUntil > nowMs) {
      return {
        allowed: false,
        retryAfterSeconds: Math.ceil((entry.lockedUntil - nowMs) / 1000),
      };
    }

    const withinWindow = entry ? nowMs - entry.windowStart < windowMs : false;
    const currentHits = withinWindow && entry ? entry.hits : 0;

    if (!recordHit) {
      return currentHits >= maxHits
        ? { allowed: false, retryAfterSeconds: windowSeconds }
        : { allowed: true, retryAfterSeconds: 0 };
    }

    const nextHits = currentHits + 1;
    const nextWindowStart =
      withinWindow && entry ? entry.windowStart : nowMs;
    const lockedUntil = nextHits > maxHits ? nowMs + windowMs : 0;

    memoryRateLimits.set(rateKey, {
      hits: nextHits,
      windowStart: nextWindowStart,
      lockedUntil,
    });

    return nextHits > maxHits
      ? { allowed: false, retryAfterSeconds: windowSeconds }
      : { allowed: true, retryAfterSeconds: 0 };
  }
}

export async function clearRateLimit(rateKey: string): Promise<void> {
  memoryRateLimits.delete(rateKey);
  try {
    const admin = getSupabaseAdmin();
    await admin.from('app_rate_limits').delete().eq('rate_key', rateKey);
  } catch {
    // ignore cleanup error
  }
}

export function parseJsonBody(req: ApiRequest): Record<string, unknown> {
  try {
    const raw = req.body;
    if (!raw) return {};
    if (typeof raw === 'object' && !Array.isArray(raw)) {
      return raw as Record<string, unknown>;
    }
    if (typeof raw === 'string') {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    }
  } catch {
    return {};
  }
  return {};
}
