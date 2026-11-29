import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { pipeline } from "@/server/services/leads";

export const GET = route(
  { name: "leads.pipeline", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => pipeline(actor(ctx)),
);
