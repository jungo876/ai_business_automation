import { z } from "zod";
import { route } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { actor } from "@/server/http/api";
import { listInbox } from "@/server/services/inbox";

const query = z.object({
  status: z.enum(["open", "closed"]).optional(),
  channel: z.enum(["widget", "whatsapp"]).optional(),
  filter: z.enum(["attention", "mine", "unread"]).optional(),
});

export const GET = route(
  { name: "inbox.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => ({ items: await listInbox(actor(ctx), readQuery(ctx.req, query)) }),
);
