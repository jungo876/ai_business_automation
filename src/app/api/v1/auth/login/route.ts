import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { AppError } from "@/server/http/errors";
import { supabaseServer } from "@/server/auth/supabase";
import { withServiceTx } from "@/server/db/client";
import { audit } from "@/server/services/audit";
import { checkRateLimit } from "@/server/ratelimit/limiter";
import { tooManyRequests } from "@/server/http/errors";
import { loginSchema } from "@/lib/validation";
import { createHash } from "node:crypto";

export const POST = route(
  {
    name: "auth.login",
    auth: "none",
    csrf: true,
    rateLimit: (ctx) => [["auth_login_ip", ctx.ip]],
  },
  async (ctx) => {
    const body = await readJson(ctx.req, loginSchema);
    // Per-account limit protects a single account from distributed guessing.
    const accountKey = createHash("sha256").update(body.email).digest("hex").slice(0, 32);
    const acct = await checkRateLimit("auth_login_account", accountKey);
    if (!acct.allowed) throw tooManyRequests(Math.ceil(acct.retryAfterMs / 1000), "Too many sign-in attempts. Try again later.");

    const supabase = await supabaseServer();
    const { data, error } = await supabase.auth.signInWithPassword({ email: body.email, password: body.password });
    if (error || !data.user) {
      await withServiceTx((tx) =>
        audit(tx, { tenantId: null, actorUserId: null, actorType: "public", action: "auth.login_failed", ipHash: ctx.ipHash, metadata: { reason: error?.code ?? "unknown" } }),
      );
      if (error?.code === "email_not_confirmed") {
        throw new AppError(403, "email_not_confirmed", "Please confirm your email address first. Check your inbox.");
      }
      // Generic message: never reveal whether the email exists.
      throw new AppError(401, "invalid_credentials", "Invalid email or password");
    }
    await withServiceTx((tx) =>
      audit(tx, { tenantId: null, actorUserId: data.user.id, actorType: "user", action: "auth.login", ipHash: ctx.ipHash }),
    );
    return { ok: true, user: { id: data.user.id, email: data.user.email } };
  },
);
