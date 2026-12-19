import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let cachedAdmin: SupabaseClient | null = null;

export function getSupabaseAdmin(): SupabaseClient {
  if (cachedAdmin) return cachedAdmin;

  const rawUrl = (process.env.SUPABASE_URL || '')
    .trim()
    .replace(/^["']|["']$/g, '');
  let url = '';
  if (rawUrl) {
    try {
      url = new URL(rawUrl).origin;
    } catch {
      url = rawUrl.replace(/\/+$/, '');
    }
  }
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '')
    .trim()
    .replace(/^["']|["']$/g, '');

  if (!url || !serviceKey) {
    throw new Error('SERVER_CONFIG_MISSING');
  }

  cachedAdmin = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });

  return cachedAdmin;
}
