import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { env } from '../config/env.js';

let supabaseClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient {
  if (!supabaseClient) {
    supabaseClient = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });
  }
  return supabaseClient;
}

export const isLiveSupabaseConfigured = (): boolean => {
  if (process.env.NODE_ENV === 'test' || env.NODE_ENV === 'test') {
    return false;
  }
  return (
    Boolean(env.SUPABASE_URL) &&
    !env.SUPABASE_URL.includes('sample-project') &&
    Boolean(env.SUPABASE_SERVICE_ROLE_KEY) &&
    !env.SUPABASE_SERVICE_ROLE_KEY.includes('sample_service_role_key')
  );
};
