import { z } from "zod";
import { route } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { auditLog } from "@/server/services/admin";

/** Tenant audit log (owners/admins). RLS restricts rows to the caller's tenants. */
export const GET = route(
  { name: "audit.tenant", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const q = readQuery(ctx.req, z.object({ before: z.string().regex(/^\d+$/).optional(), limit: z.coerce.number().int().min(1).max(200).default(100) }));
    const rows = await auditLog(ctx.user, { tenantId: ctx.auth.tenant.id, before: q.before, limit: q.limit });
    return {
      items: rows.map((r) => ({
        id: r.id,
        actorType: r.actor_type,
        actorEmail: r.actor_email,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        requestId: r.request_id,
        metadata: r.metadata,
        createdAt: r.created_at.toISOString(),
      })),
    };
  },
);
