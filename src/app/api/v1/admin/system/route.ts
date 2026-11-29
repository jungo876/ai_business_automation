import { route } from "@/server/http/handler";
import { systemOverview } from "@/server/services/admin";

export const GET = route(
  { name: "admin.system", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => systemOverview(ctx.user),
);
