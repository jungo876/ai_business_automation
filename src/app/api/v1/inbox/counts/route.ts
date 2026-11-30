import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { inboxCounts } from "@/server/services/inbox";

export const GET = route(
  { name: "inbox.counts", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => inboxCounts(actor(ctx)),
);
