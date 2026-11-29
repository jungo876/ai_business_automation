import { cookies } from "next/headers";
import { z } from "zod";
import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { forbidden } from "@/server/http/errors";
import { ACTIVE_TENANT_COOKIE, listMemberships } from "@/server/auth/session";

/** Switch the active business. Membership is verified server-side. */
export const POST = route({ name: "tenants.switch", auth: "user" }, async (ctx) => {
  const { tenantId } = await readJson(ctx.req, z.object({ tenantId: z.uuid() }));
  const memberships = await listMemberships(ctx.user);
  if (!memberships.some((m) => m.id === tenantId)) throw forbidden("You are not a member of that business");
  (await cookies()).set(ACTIVE_TENANT_COOKIE, tenantId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  return { ok: true };
});
