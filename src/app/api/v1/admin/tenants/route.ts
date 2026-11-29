import { z } from "zod";
import { route } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { listTenants } from "@/server/services/admin";

export const GET = route(
  { name: "admin.tenants.list", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => {
    const { q } = readQuery(ctx.req, z.object({ q: z.string().max(100).optional() }));
    const rows = await listTenants(ctx.user, q);
    return {
      items: rows.map((r) => ({
        id: r.id,
        name: r.name,
        slug: r.slug,
        planId: r.plan_id,
        status: r.status,
        trialEndsAt: r.trial_ends_at?.toISOString() ?? null,
        createdAt: r.created_at.toISOString(),
        members: r.members,
        leadsThisMonth: r.leads_month,
        aiMessagesThisMonth: r.ai_month,
        ownerEmail: r.owner_email,
      })),
    };
  },
);
