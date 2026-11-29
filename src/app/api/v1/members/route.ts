import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { listMembers } from "@/server/services/tenants";

export const GET = route(
  { name: "members.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => ({ items: await listMembers(actor(ctx)) }),
);
