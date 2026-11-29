import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { env } from "../config/env";

/**
 * Supabase client bound to the current request's cookies. Used for auth operations
 * (sign-in, sign-up, sign-out, session verification). Data access does NOT go through
 * PostgREST; see src/server/db/client.ts.
 */
export async function supabaseServer(): Promise<SupabaseClient> {
  const store = await cookies();
  const e = env();
  return createServerClient(e.NEXT_PUBLIC_SUPABASE_URL, e.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return store.getAll();
      },
      setAll(list) {
        try {
          for (const { name, value, options } of list) store.set(name, value, options);
        } catch {
          // Called from a Server Component render: cookies are read-only there. The proxy
          // refreshes the session cookie on navigation, so this is safe to ignore.
        }
      },
    },
  });
}

const g = globalThis as unknown as { __supabaseAdmin?: SupabaseClient };

/** Service-role client. Server only. Used for Storage and Auth admin APIs. */
export function supabaseAdmin(): SupabaseClient {
  if (!g.__supabaseAdmin) {
    const e = env();
    g.__supabaseAdmin = createClient(e.NEXT_PUBLIC_SUPABASE_URL, e.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  }
  return g.__supabaseAdmin;
}
