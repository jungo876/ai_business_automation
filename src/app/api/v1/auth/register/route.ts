import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { AppError } from "@/server/http/errors";
import { supabaseServer } from "@/server/auth/supabase";
import { env } from "@/server/config/env";
import { registerSchema } from "@/lib/validation";
import { logger } from "@/server/observability/logger";

export const POST = route(
  {
    name: "auth.register",
    auth: "none",
    csrf: true,
    rateLimit: (ctx) => [["auth_register_ip", ctx.ip]],
  },
  async (ctx) => {
    const body = await readJson(ctx.req, registerSchema);
    const supabase = await supabaseServer();
    const { data, error } = await supabase.auth.signUp({
      email: body.email,
      password: body.password,
      options: {
        data: { full_name: body.fullName },
        emailRedirectTo: new URL("/auth/callback?next=/onboarding", env().APP_URL).toString(),
      },
    });
    if (error) {
      logger.info({ code: error.code }, "signup_rejected");
      if (error.code === "weak_password") throw new AppError(422, "weak_password", error.message);
      if (error.code === "over_email_send_rate_limit" || error.status === 429) {
        throw new AppError(429, "rate_limited", "Too many sign-ups right now. Please try again in a few minutes.");
      }
      // Do not leak whether an account already exists.
      throw new AppError(400, "signup_failed", "We couldn't create your account. Check your details and try again.");
    }
    return {
      ok: true,
      // When email confirmation is enabled, Supabase returns no session until confirmed.
      needsEmailConfirmation: !data.session,
    };
  },
);
