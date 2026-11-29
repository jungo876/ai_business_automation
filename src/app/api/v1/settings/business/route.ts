import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { actor } from "@/server/http/api";
import { getTenantSettings, invalidateWidgetCache, updateTenantSettings } from "@/server/services/tenants";
import { tenantSettingsSchema } from "@/lib/validation";

export const GET = route(
  { name: "settings.business.get", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => getTenantSettings(actor(ctx)),
);

export const PATCH = route(
  { name: "settings.business.update", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const result = await updateTenantSettings(actor(ctx), await readJson(ctx.req, tenantSettingsSchema));
    invalidateWidgetCache();
    return result;
  },
);
