import { z } from "zod";
import { route } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { auditLog } from "@/server/services/admin";

export const GET = route(
  { name: "admin.audit", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => {
    const q = readQuery(
      ctx.req,
      z.object({
        tenantId: z.uuid().optional(),
        before: z.string().regex(/^\d+$/).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(100),
      }),
    );
    const rows = await auditLog(ctx.user, q);
    return { items: rows.map((r) => ({ ...r, created_at: r.created_at.toISOString() })) };
  },
);
