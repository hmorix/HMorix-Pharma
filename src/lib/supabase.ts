import { createClient, type SupabaseClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    !supabaseUrl.includes('your-project-ref') &&
    !supabaseAnonKey.includes('your-public-anon-key')
);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    })
  : null;

export function getSiteUrl(): string {
  const configured = import.meta.env.VITE_PUBLIC_SITE_URL as string | undefined;
  if (configured && configured.startsWith('http')) return configured.replace(/\/+$/, '');
  return typeof window !== 'undefined' ? window.location.origin : 'https://pharma.hmorix.in';
}

/**
 * Deterministic auth email mapping for Phone + Password login without paid SMS OTP.
 */
export function phoneToAuthEmail(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, '').slice(-10);
  return `ph_${digits}@phone.hmorix.in`;
}
