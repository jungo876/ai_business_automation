import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { AppError } from "@/server/http/errors";
import { supabaseServer } from "@/server/auth/supabase";
import { withServiceTx } from "@/server/db/client";
import { audit } from "@/server/services/audit";
import { resetPasswordSchema } from "@/lib/validation";

/** Sets a new password for the signed-in user (recovery session from the email link). */
export const POST = route(
  { name: "auth.reset_password", auth: "user", rateLimit: (ctx) => [["auth_reset_ip", ctx.ip]] },
  async (ctx) => {
    const body = await readJson(ctx.req, resetPasswordSchema);
    const supabase = await supabaseServer();
    const { error } = await supabase.auth.updateUser({ password: body.password });
    if (error) throw new AppError(400, "password_update_failed", error.message);
    await withServiceTx((tx) =>
      audit(tx, { tenantId: null, actorUserId: ctx.user.userId, actorType: "user", action: "auth.password_changed", ipHash: ctx.ipHash }),
    );
    return { ok: true };
  },
);
