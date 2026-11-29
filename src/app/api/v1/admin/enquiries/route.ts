import { route } from "@/server/http/handler";
import { listEnquiries } from "@/server/services/admin";

export const GET = route(
  { name: "admin.enquiries", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => ({ items: await listEnquiries(ctx.user) }),
);
