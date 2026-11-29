import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { listOutbound } from "@/server/automation/workflows";

export const GET = route(
  { name: "outbound.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const rows = await listOutbound(actor(ctx));
    return {
      items: rows.map((r) => ({
        id: r.id,
        channel: r.channel,
        to: r.to_address,
        subject: r.subject,
        status: r.status,
        provider: r.provider,
        error: r.error,
        attempts: r.attempts,
        createdAt: r.created_at.toISOString(),
        sentAt: r.sent_at?.toISOString() ?? null,
      })),
    };
  },
);
