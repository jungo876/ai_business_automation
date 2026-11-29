import { cookies } from "next/headers";
import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { created } from "@/server/http/api";
import { ACTIVE_TENANT_COOKIE } from "@/server/auth/session";
import { createTenantForUser } from "@/server/services/tenants";
import { onboardingSchema } from "@/lib/validation";

/** Create the user's business (tenant) after sign-up. The user becomes its owner. */
export const POST = route(
  { name: "onboarding.create", auth: "user", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const body = await readJson(ctx.req, onboardingSchema);
    const tenantId = await createTenantForUser(ctx.user, body);
    (await cookies()).set(ACTIVE_TENANT_COOKIE, tenantId, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 365,
    });
    return created({ tenantId });
  },
);
