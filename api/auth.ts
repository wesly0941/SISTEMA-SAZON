import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import {
  type ApiRequest,
  type ApiResponse,
  applySecurityHeaders,
  checkRateLimit,
  clearRateLimit,
  clearSessionCookie,
  getClientIp,
  getSession,
  hashPassword,
  parseJsonBody,
  setSessionCookie,
  verifyCsrf,
  verifyPassword,
} from './_lib/security.js';
import { cleanText } from './_lib/validators.js';

const LOGIN_MAX_FAILED_ATTEMPTS = 5;
const LOGIN_LOCKOUT_SECONDS = 15 * 60; // 15 minutes

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (!applySecurityHeaders(req, res)) return;

  try {
    const admin = getSupabaseAdmin();

    if (req.method === 'GET') {
      const ip = getClientIp(req);
      const rl = await checkRateLimit(`auth_get:${ip}`, 60, 60, true);
      if (!rl.allowed) {
        res.status(429).json({
          error: 'Demasiadas solicitudes. Espere un momento e intente de nuevo.',
        });
        return;
      }

      const session = getSession(req);
      // Only return public client names (id + nombre) + global UI theme mode — never keys
      const [{ data: clientsData }, { data: themeRow }] = await Promise.all([
        admin
          .from('clientes')
          .select('id, nombre')
          .order('nombre', { ascending: true }),
        admin
          .from('app_config')
          .select('value')
          .eq('key', 'app_theme')
          .maybeSingle(),
      ]);

      const allowedThemes = [
        'auto',
        'normal',
        'dark',
        'navidad',
        'halloween',
        'san_valentin',
        'carnaval',
      ];
      const themeMode =
        themeRow?.value && allowedThemes.includes(themeRow.value)
          ? themeRow.value
          : 'auto';

      res.status(200).json({
        user: session
          ? { nombre: session.nombre, role: session.role }
          : null,
        clients: (clientsData || []).map((c) => ({
          id: c.id,
          nombre: c.nombre,
        })),
        themeMode,
      });
      return;
    }

    if (req.method !== 'POST') {
      res.status(405).json({ error: 'Método no permitido.' });
      return;
    }

    if (!verifyCsrf(req, res)) return;

    const body = parseJsonBody(req);
    const action = body.action;

    if (action === 'logout') {
      clearSessionCookie(req, res);
      res.status(200).json({ ok: true });
      return;
    }

    const ip = getClientIp(req);
    const ipLimitKey = `login_v2_fail_ip:${ip}`;
    const ipCheck = await checkRateLimit(
      ipLimitKey,
      LOGIN_MAX_FAILED_ATTEMPTS,
      LOGIN_LOCKOUT_SECONDS,
      false
    );
    if (!ipCheck.allowed) {
      const mins = Math.max(1, Math.ceil(ipCheck.retryAfterSeconds / 60));
      res.status(429).json({
        error: `Demasiados intentos fallidos. Intente nuevamente en ${mins} min.`,
      });
      return;
    }

    if (action === 'login_internal') {
      const usuario = cleanText(body.usuario, 1, 60);
      const password =
        typeof body.password === 'string' &&
        body.password.length >= 1 &&
        body.password.length <= 128
          ? body.password
          : null;

      if (!usuario || !password) {
        res.status(400).json({ error: 'Ingrese usuario y contraseña válidos.' });
        return;
      }

      const userLimitKey = `login_v2_fail_user:${usuario.toLowerCase()}`;
      const userCheck = await checkRateLimit(
        userLimitKey,
        LOGIN_MAX_FAILED_ATTEMPTS,
        LOGIN_LOCKOUT_SECONDS,
        false
      );
      if (!userCheck.allowed) {
        const mins = Math.max(1, Math.ceil(userCheck.retryAfterSeconds / 60));
        res.status(429).json({
          error: `Cuenta bloqueada temporalmente por intentos fallidos. Intente en ${mins} min.`,
        });
        return;
      }

      const { data: userRows, error } = await admin
        .from('usuarios')
        .select('id, usuario, password, rol');

      const userRow = (userRows || []).find(
        (u) => String(u.usuario).trim().toLowerCase() === usuario.toLowerCase()
      );

      if (error || !userRow) {
        await Promise.all([
          checkRateLimit(ipLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
          checkRateLimit(userLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
        ]);
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      const { valid, needsUpgrade } = await verifyPassword(
        password,
        userRow.password
      );
      if (!valid) {
        await Promise.all([
          checkRateLimit(ipLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
          checkRateLimit(userLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
        ]);
        res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
        return;
      }

      if (needsUpgrade) {
        const upgradedHash = hashPassword(password);
        await admin
          .from('usuarios')
          .update({ password: upgradedHash })
          .eq('id', userRow.id);
      }

      await Promise.all([clearRateLimit(ipLimitKey), clearRateLimit(userLimitKey)]);

      const role = userRow.rol === 'supervisor' ? 'supervisor' : 'cocina';
      const nombre =
        role === 'supervisor' ? 'Supervisor General' : 'Jefa de Cocina';

      setSessionCookie(req, res, {
        sub: `user:${userRow.id}`,
        role,
        nombre,
      });

      res.status(200).json({ user: { nombre, role } });
      return;
    }

    if (action === 'login_client') {
      const cliente = cleanText(body.cliente, 1, 120);
      const clave =
        typeof body.clave === 'string' &&
        body.clave.length >= 1 &&
        body.clave.length <= 128
          ? body.clave
          : null;

      if (!cliente || !clave) {
        res.status(400).json({ error: 'Seleccione su empresa e ingrese la clave.' });
        return;
      }

      const clientLimitKey = `login_v2_fail_client:${cliente.toLowerCase()}`;
      const clientCheck = await checkRateLimit(
        clientLimitKey,
        LOGIN_MAX_FAILED_ATTEMPTS,
        LOGIN_LOCKOUT_SECONDS,
        false
      );
      if (!clientCheck.allowed) {
        const mins = Math.max(1, Math.ceil(clientCheck.retryAfterSeconds / 60));
        res.status(429).json({
          error: `Acceso bloqueado temporalmente por intentos fallidos. Intente en ${mins} min.`,
        });
        return;
      }

      const { data: clientRow, error } = await admin
        .from('clientes')
        .select('id, nombre, clave_portal')
        .eq('nombre', cliente)
        .maybeSingle();

      if (error || !clientRow || !clientRow.clave_portal) {
        await Promise.all([
          checkRateLimit(ipLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
          checkRateLimit(clientLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
        ]);
        res.status(401).json({ error: 'Clave de acceso incorrecta para este cliente.' });
        return;
      }

      const { valid, needsUpgrade } = await verifyPassword(
        clave,
        clientRow.clave_portal
      );
      if (!valid) {
        await Promise.all([
          checkRateLimit(ipLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
          checkRateLimit(clientLimitKey, LOGIN_MAX_FAILED_ATTEMPTS, LOGIN_LOCKOUT_SECONDS, true),
        ]);
        res.status(401).json({ error: 'Clave de acceso incorrecta para este cliente.' });
        return;
      }

      if (needsUpgrade) {
        const upgradedHash = hashPassword(clave);
        await admin
          .from('clientes')
          .update({ clave_portal: upgradedHash })
          .eq('id', clientRow.id);
      }

      await Promise.all([clearRateLimit(ipLimitKey), clearRateLimit(clientLimitKey)]);

      setSessionCookie(req, res, {
        sub: `client:${clientRow.id}`,
        role: 'cliente',
        nombre: clientRow.nombre,
      });

      res.status(200).json({
        user: { nombre: clientRow.nombre, role: 'cliente' },
      });
      return;
    }

    res.status(400).json({ error: 'Acción de autenticación no reconocida.' });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'INTERNAL_ERROR';
    if (code === 'SERVER_CONFIG_MISSING' || code === 'SESSION_SECRET_MISSING') {
      res.status(503).json({
        error: 'El servidor está pendiente de configuración de variables de seguridad.',
      });
      return;
    }
    res.status(500).json({ error: 'Error interno al procesar la autenticación.' });
  }
}
