import { NextResponse } from "next/server";
import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { enforceRateLimits } from "@/server/ratelimit/limiter";
import { preflight, requireWidgetTenant, withCors } from "@/server/http/public";
import { chat } from "@/server/ai/chat";
import { chatRequestSchema } from "@/lib/validation";

/** Website chatbot endpoint (anonymous visitors). */
export const POST = route(
  { name: "public.chat", auth: "none", cors: true, rateLimit: (ctx) => [["public_chat_ip", ctx.ip]] },
  async (ctx) => {
    const tenant = await requireWidgetTenant(ctx.req, { requireWidget: true });
    await enforceRateLimits([["public_chat_tenant", tenant.id]]);
    const body = await readJson(ctx.req, chatRequestSchema, 32 * 1024);
    const reply = await chat({
      tenantId: tenant.id,
      limits: tenant.limits,
      channel: "widget",
      message: body.message,
      conversationId: body.conversationId,
      visitorId: body.visitorId,
    });
    return withCors(NextResponse.json(reply), ctx.req);
  },
);

export function OPTIONS(req: Request) {
  return preflight(req);
}
