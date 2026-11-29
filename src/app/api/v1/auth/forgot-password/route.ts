import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { supabaseServer } from "@/server/auth/supabase";
import { env } from "@/server/config/env";
import { forgotPasswordSchema } from "@/lib/validation";
import { logger } from "@/server/observability/logger";

export const POST = route(
  { name: "auth.forgot_password", auth: "none", csrf: true, rateLimit: (ctx) => [["auth_reset_ip", ctx.ip]] },
  async (ctx) => {
    const body = await readJson(ctx.req, forgotPasswordSchema);
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.resetPasswordForEmail(body.email, {
      redirectTo: new URL("/auth/callback?next=/reset-password", env().APP_URL).toString(),
    });
    if (error) logger.info({ code: error.code }, "password_reset_request_error");
    // Always the same response (no account enumeration).
    return { ok: true, message: "If an account exists for this email, a reset link has been sent." };
  },
);
