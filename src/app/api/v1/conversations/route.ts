import { route } from "@/server/http/handler";
import { listConversations } from "@/server/ai/chat";

export const GET = route(
  { name: "conversations.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const rows = await listConversations(ctx.user, ctx.auth.tenant.id);
    return {
      items: rows.map((r) => ({
        id: r.id,
        channel: r.channel,
        title: r.title,
        messageCount: r.message_count,
        leadId: r.lead_id,
        lastMessageAt: r.last_message_at.toISOString(),
        createdAt: r.created_at.toISOString(),
      })),
    };
  },
);
