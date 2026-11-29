import { NextResponse } from "next/server";
import { z } from "zod";
import { route } from "@/server/http/handler";
import { readQuery, uuidParam } from "@/server/http/request";
import { preflight, requireWidgetTenant, withCors } from "@/server/http/public";
import { getVisitorMessages } from "@/server/ai/chat";

/** A widget visitor reloading the page fetches their own conversation (visitor id must match). */
export const GET = route<{ id: string }, "none">(
  { name: "public.conversation", auth: "none", cors: true, rateLimit: (ctx) => [["public_widget_config_ip", ctx.ip]] },
  async (ctx) => {
    const tenant = await requireWidgetTenant(ctx.req, { requireWidget: true });
    const { visitorId } = readQuery(ctx.req, z.object({ visitorId: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/), key: z.string().optional() }));
    const rows = await getVisitorMessages(tenant.id, uuidParam(ctx.params.id), visitorId);
    return withCors(
      NextResponse.json({
        items: rows.map((m) => ({ id: m.id, role: m.role, content: m.content, sources: m.sources, createdAt: m.created_at.toISOString() })),
      }),
      ctx.req,
    );
  },
);

export function OPTIONS(req: Request) {
  return preflight(req);
}
