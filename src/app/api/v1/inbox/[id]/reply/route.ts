import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, afterWrite, created } from "@/server/http/api";
import { replyToConversation } from "@/server/services/inbox";
import { inboxReplySchema } from "@/lib/validation";

export const POST = route<{ id: string }, "tenant">(
  { name: "inbox.reply", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const { text } = await readJson(ctx.req, inboxReplySchema, 32 * 1024);
    const msg = await replyToConversation(actor(ctx), uuidParam(ctx.params.id), text);
    afterWrite();
    return created(msg);
  },
);
