import { route } from "@/server/http/handler";
import { readJson, readQuery } from "@/server/http/request";
import { actor, afterWrite } from "@/server/http/api";
import { createLead, listLeads } from "@/server/services/leads";
import { readIdempotencyKey, withIdempotency } from "@/server/services/idempotency";
import { leadCreateSchema, leadListQuerySchema } from "@/lib/validation";
import { NextResponse } from "next/server";

export const GET = route(
  { name: "leads.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => listLeads(actor(ctx), readQuery(ctx.req, leadListQuerySchema)),
);

export const POST = route(
  { name: "leads.create", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const body = await readJson(ctx.req, leadCreateSchema);
    const key = readIdempotencyKey(ctx.req);
    const result = await withIdempotency(`leads:${ctx.auth.tenant.id}`, key, body, async () => ({
      status: 201,
      body: await createLead(actor(ctx), body),
    }));
    afterWrite();
    return NextResponse.json(result.body, {
      status: result.status,
      headers: result.replayed ? { "idempotent-replayed": "true" } : undefined,
    });
  },
);
