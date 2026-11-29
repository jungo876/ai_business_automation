import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "../config/env";

const g = globalThis as unknown as { __supabaseAdmin?: SupabaseClient };

/**
 * Service-role Supabase client. SERVER ONLY (holds the service key). Used for Storage
 * and Auth admin APIs. Safe to import from the background worker (no Next.js imports).
 */
export function supabaseAdmin(): SupabaseClient {
  if (!g.__supabaseAdmin) {
    const e = env();
    g.__supabaseAdmin = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return g.__supabaseAdmin;
}
