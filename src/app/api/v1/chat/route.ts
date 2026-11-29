import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { chat } from "@/server/ai/chat";
import { chatRequestSchema } from "@/lib/validation";

/** Dashboard assistant: lets the business test its chatbot against its own knowledge base. */
export const POST = route(
  {
    name: "chat.dashboard",
    auth: "tenant",
    rateLimit: (ctx) => [
      ["ai_chat_user", ctx.user.userId],
      ["api_user", ctx.user.userId],
    ],
  },
  async (ctx) => {
    const body = await readJson(ctx.req, chatRequestSchema, 64 * 1024);
    return chat({
      tenantId: ctx.auth.tenant.id,
      limits: ctx.auth.tenant.limits,
      channel: "dashboard",
      message: body.message,
      conversationId: body.conversationId,
      user: ctx.user,
    });
  },
);
