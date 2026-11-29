import { NextResponse } from "next/server";
import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { afterWrite } from "@/server/http/api";
import { enforceRateLimits } from "@/server/ratelimit/limiter";
import { preflight, requireWidgetTenant, withCors } from "@/server/http/public";
import { createPublicLead } from "@/server/services/leads";
import { readIdempotencyKey, withIdempotency } from "@/server/services/idempotency";
import { publicLeadSchema } from "@/lib/validation";

/**
 * Public lead capture for the website widget and for HTML/JS forms on a customer's own
 * site. Protected by: per-IP + per-tenant rate limits, a honeypot field, origin
 * allow-list, duplicate detection, plan quota and optional Idempotency-Key.
 */
export const POST = route(
  { name: "public.lead", auth: "none", cors: true, rateLimit: (ctx) => [["public_lead_ip", ctx.ip]] },
  async (ctx) => {
    const tenant = await requireWidgetTenant(ctx.req);
    await enforceRateLimits([["public_lead_tenant", tenant.id]]);
    const body = await readJson(ctx.req, publicLeadSchema, 32 * 1024);

    // Honeypot filled => almost certainly a bot. Pretend success, store nothing.
    if (body.website && body.website.trim() !== "") {
      return withCors(NextResponse.json({ ok: true }, { status: 201 }), ctx.req);
    }

    const source = body.conversationId ? "chatbot" : "website_form";
    const result = await withIdempotency(`public-lead:${tenant.id}`, readIdempotencyKey(ctx.req), body, async () => {
      const r = await createPublicLead(tenant, body, source, ctx.ipHash);
      // Do not reveal internal ids or duplicate status to anonymous callers.
      void r;
      return { status: 201, body: { ok: true } };
    });
    afterWrite();
    return withCors(NextResponse.json(result.body, { status: result.status }), ctx.req);
  },
);

export function OPTIONS(req: Request) {
  return preflight(req);
}
