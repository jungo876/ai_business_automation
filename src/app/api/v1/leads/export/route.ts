import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { exportLeadsCsv } from "@/server/services/export";

/** Download all leads as CSV (owners/admins; audit-logged). */
export const GET = route(
  { name: "leads.export", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["upload_user", ctx.user.userId]] },
  async (ctx) => {
    const { csv } = await exportLeadsCsv(actor(ctx));
    const date = new Date().toISOString().slice(0, 10);
    // UTF-8 BOM so Excel shows ₹ and Indian names correctly.
    return new Response("﻿" + csv, {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="leads-${date}.csv"`,
      },
    });
  },
);
