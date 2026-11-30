import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor } from "@/server/http/api";
import { getThread, updateConversation } from "@/server/services/inbox";
import { conversationPatchSchema } from "@/lib/validation";

type P = { id: string };

export const GET = route<P, "tenant">(
  { name: "inbox.get", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => getThread(actor(ctx), uuidParam(ctx.params.id)),
);

export const PATCH = route<P, "tenant">(
  { name: "inbox.update", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await updateConversation(actor(ctx), uuidParam(ctx.params.id), await readJson(ctx.req, conversationPatchSchema));
    return { ok: true };
  },
);
