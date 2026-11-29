import { cookies } from "next/headers";
import { route } from "@/server/http/handler";
import { supabaseServer } from "@/server/auth/supabase";
import { ACTIVE_TENANT_COOKIE } from "@/server/auth/session";

export const POST = route({ name: "auth.logout", auth: "none", csrf: true }, async () => {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  (await cookies()).delete(ACTIVE_TENANT_COOKIE);
  return { ok: true };
});
