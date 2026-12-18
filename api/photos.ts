import { getSupabaseAdmin } from './_lib/supabaseAdmin.js';
import {
  type ApiRequest,
  type ApiResponse,
  applySecurityHeaders,
  checkRateLimit,
  getClientIp,
  requireSession,
} from './_lib/security.js';

const MAX_IDS_PER_BATCH = 10;

export default async function handler(req: ApiRequest, res: ApiResponse) {
  if (!applySecurityHeaders(req, res)) return;

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Método no permitido.' });
    return;
  }

  const ip = getClientIp(req);
  const rl = await checkRateLimit(`api_photos:${ip}`, 120, 60, true);
  if (!rl.allowed) {
    res.status(429).json({ error: 'Demasiadas peticiones de imágenes.' });
    return;
  }

  const session = requireSession(req, res);
  if (!session) return;

  const rawIds =
    typeof req.query?.ids === 'string'
      ? req.query.ids
      : Array.isArray(req.query?.ids)
      ? req.query.ids.join(',')
      : '';

  const ids = Array.from(
    new Set(
      rawIds
        .split(',')
        .map((part) => Number(part.trim()))
        .filter((n) => Number.isInteger(n) && n > 0)
    )
  ).slice(0, MAX_IDS_PER_BATCH);

  if (ids.length === 0) {
    res.status(200).json({ photos: {} });
    return;
  }

  try {
    const admin = getSupabaseAdmin();
    let query = admin
      .from('comidas_servidas')
      .select('id, foto_url')
      .in('id', ids);

    // Enforce row-level ownership: clients can ONLY view photos of their own meals
    if (session.role === 'cliente') {
      query = query.eq('cliente', session.nombre);
    }

    const { data, error } = await query;
    if (error) {
      res.status(500).json({ error: 'No se pudieron obtener las fotografías.' });
      return;
    }

    const photos: Record<number, string> = {};
    for (const row of (data || []) as Array<{ id: number; foto_url?: string | null }>) {
      photos[row.id] = row.foto_url || '';
    }

    res.status(200).json({ photos });
  } catch {
    res.status(500).json({ error: 'Error al consultar las fotografías.' });
  }
}
