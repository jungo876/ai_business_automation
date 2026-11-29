import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { updateTenantAdmin } from "@/server/services/admin";
import { adminTenantUpdateSchema } from "@/lib/validation";

export const PATCH = route<{ id: string }, "platform_admin">(
  { name: "admin.tenants.update", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => {
    await updateTenantAdmin(ctx.user, uuidParam(ctx.params.id), await readJson(ctx.req, adminTenantUpdateSchema));
    return { ok: true };
  },
);
