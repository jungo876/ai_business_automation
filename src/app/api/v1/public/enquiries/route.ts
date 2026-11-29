import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { afterWrite, created } from "@/server/http/api";
import { withServiceTx } from "@/server/db/client";
import { enqueueJob } from "@/server/jobs/queue";
import { audit } from "@/server/services/audit";
import { enquirySchema } from "@/lib/validation";

/** Marketing-site contact form (platform-level sales enquiries). */
export const POST = route(
  { name: "public.enquiry", auth: "none", csrf: true, rateLimit: (ctx) => [["public_enquiry_ip", ctx.ip]] },
  async (ctx) => {
    const body = await readJson(ctx.req, enquirySchema, 32 * 1024);
    if (body.website && body.website.trim() !== "") return created({ ok: true }); // honeypot
    await withServiceTx(async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        insert into app.enquiries (name, email, phone, company, message, plan_interest, ip_hash)
        values (${body.name}, ${body.email}, ${body.phone}, ${body.company}, ${body.message}, ${body.planInterest ?? null}, ${ctx.ipHash})
        returning id`;
      await enqueueJob(tx, { tenantId: null, type: "notification.enquiry", payload: { enquiryId: row.id }, idempotencyKey: `enquiry:${row.id}` });
      await audit(tx, { tenantId: null, actorUserId: null, actorType: "public", action: "enquiry.create", entityType: "enquiry", entityId: row.id, ipHash: ctx.ipHash });
    });
    afterWrite();
    return created({ ok: true });
  },
);
