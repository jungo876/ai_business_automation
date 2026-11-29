import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { created } from "@/server/http/api";
import { listPlans, upsertPlan } from "@/server/services/admin";
import { planSchema } from "@/lib/validation";

export const GET = route(
  { name: "admin.plans.list", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => ({ items: await listPlans(ctx.user) }),
);

export const POST = route(
  { name: "admin.plans.upsert", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => {
    await upsertPlan(ctx.user, await readJson(ctx.req, planSchema));
    return created({ ok: true });
  },
);
