import { route } from "@/server/http/handler";
import { uuidParam } from "@/server/http/request";
import { getConversationMessages } from "@/server/ai/chat";

export const GET = route<{ id: string }, "tenant">(
  { name: "conversations.get", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const rows = await getConversationMessages(ctx.user, ctx.auth.tenant.id, uuidParam(ctx.params.id));
    return {
      items: rows.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        sources: m.sources,
        outcome: m.outcome,
        model: m.model,
        createdAt: m.created_at.toISOString(),
      })),
    };
  },
);
