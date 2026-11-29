import { cookies } from "next/headers";
import { z } from "zod";
import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { ACTIVE_TENANT_COOKIE } from "@/server/auth/session";
import { acceptInvitation } from "@/server/services/tenants";

export const POST = route(
  { name: "invitations.accept", auth: "user", rateLimit: (ctx) => [["invite_user", ctx.user.userId]] },
  async (ctx) => {
    const { token } = await readJson(ctx.req, z.object({ token: z.string().min(20).max(100) }));
    const tenantId = await acceptInvitation(ctx.user, token);
    (await cookies()).set(ACTIVE_TENANT_COOKIE, tenantId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return { tenantId };
  },
);
