import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string;

if (!supabaseUrl || !supabaseAnonKey) {
  // Surface a clear configuration error instead of a cryptic network failure.
  console.error(
    'Missing Supabase configuration. Define VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in .env',
  );
}

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export function getErrorMessage(err: unknown): string {
  if (!err) return 'Something went wrong. Please try again.';
  if (typeof err === 'string') return err;
  const anyErr = err as { message?: string; error_description?: string; details?: string; hint?: string; code?: string };
  const msg = anyErr.message || anyErr.error_description || anyErr.details || 'Something went wrong. Please try again.';
  // Clean PostgREST / Postgres error prefixes
  return msg
    .replace(/^PARTY_HAS_HISTORY:\s*/, '')
    .replace(/^PRODUCT_HAS_HISTORY:\s*/, '')
    .replace(/^duplicate key value violates unique constraint "[^"]+"\s*/, 'A record with the same name already exists. ')
    .trim();
}

export function isDuplicateError(err: unknown): boolean {
  const code = (err as { code?: string } | null)?.code;
  const msg = getErrorMessage(err).toLowerCase();
  return code === '23505' || msg.includes('duplicate key') || msg.includes('unique constraint');
}

export function isHistoryError(err: unknown): boolean {
  const msg = getErrorMessage(err).toLowerCase();
  return msg.includes('history') && (msg.includes('archive') || msg.includes('transaction'));
}
