import { env } from "../config/env";
import { withServiceTx } from "../db/client";
import { ingestDocument } from "../ai/ingest";
import { handleStep, handleTrigger } from "../automation/workflows";
import { dashboardLink, deliverOutbound, queueEmail } from "../notifications/outbound";
import { logger } from "../observability/logger";
import { PermanentJobError, reclaimStaleJobs, type Job } from "./queue";
import { whatsappReply, whatsappSendText } from "./whatsapp-jobs";
import { appointmentReminder } from "../services/appointments";

export type JobHandler = (job: Job) => Promise<void>;

async function notifyNewLead(job: Job) {
  const tenantId = job.tenant_id!;
  const leadId = String(job.payload.leadId ?? "");
  await withServiceTx(async (tx) => {
    const [row] = await tx<
      { name: string; email: string | null; phone: string | null; message: string | null; source: string; tenant_name: string; settings: Record<string, unknown> }[]
    >`
      select l.name, l.email, l.phone, l.message, l.source, t.name as tenant_name, t.settings
      from app.leads l join app.tenants t on t.id = l.tenant_id
      where l.tenant_id = ${tenantId} and l.id = ${leadId} and l.deleted_at is null`;
    if (!row) return;
    const recipients = (Array.isArray(row.settings?.notifyEmails) ? (row.settings.notifyEmails as string[]) : []).slice(0, 10);
    for (const to of recipients) {
      await queueEmail(tx, {
        tenantId,
        to,
        subject: `New lead: ${row.name}`,
        body: [
          `You have a new lead for ${row.tenant_name}.`,
          `Name: ${row.name}\nEmail: ${row.email ?? "-"}\nPhone: ${row.phone ?? "-"}\nSource: ${row.source}`,
          row.message ? `Message:\n${row.message}` : "",
          `Open in dashboard: ${dashboardLink(`/dashboard/leads/${leadId}`)}`,
        ]
          .filter(Boolean)
          .join("\n\n"),
        leadId: null,
        idempotencyKey: `newlead:${leadId}:${to}`,
      });
    }
  });
}

async function sendInvite(job: Job) {
  const tenantId = job.tenant_id!;
  const invitationId = String(job.payload.invitationId ?? "");
  const token = String(job.payload.token ?? "");
  if (!token) return; // already sent and purged
  await withServiceTx(async (tx) => {
    const [inv] = await tx<{ email: string; role: string; tenant_name: string; inviter: string | null }[]>`
      select i.email, i.role, t.name as tenant_name, p.full_name as inviter
      from app.tenant_invitations i
      join app.tenants t on t.id = i.tenant_id
      left join app.profiles p on p.user_id = i.invited_by
      where i.id = ${invitationId} and i.tenant_id = ${tenantId} and i.accepted_at is null and i.expires_at > now()`;
    if (inv) {
      await queueEmail(tx, {
        tenantId,
        to: inv.email,
        subject: `You're invited to join ${inv.tenant_name}`,
        body: [
          `${inv.inviter || "A teammate"} invited you to join ${inv.tenant_name} as ${inv.role === "admin" ? "an admin" : "a team member"}.`,
          `Accept the invitation (valid for 7 days):\n${dashboardLink(`/invite/${token}`)}`,
          `If you weren't expecting this, you can ignore this email.`,
        ].join("\n\n"),
        idempotencyKey: `invite:${invitationId}`,
      });
    }
    // Purge the raw token from the job payload once the email is queued.
    await tx`update app.jobs set payload = payload - 'token' where id = ${job.id}`;
  });
}

async function notifyEnquiry(job: Job) {
  const to = env().ENQUIRY_NOTIFY_EMAIL;
  if (!to) return;
  const id = String(job.payload.enquiryId ?? "");
  await withServiceTx(async (tx) => {
    const [e] = await tx<{ name: string; email: string; phone: string | null; company: string | null; message: string; plan_interest: string | null }[]>`
      select name, email, phone, company, message, plan_interest from app.enquiries where id = ${id}`;
    if (!e) return;
    // Platform-level email: use a pseudo tenant-less send through the email provider directly.
    const { emailProvider } = await import("../notifications/email");
    await emailProvider().send({
      to,
      subject: `New enquiry from ${e.name}${e.company ? ` (${e.company})` : ""}`,
      text: `Name: ${e.name}\nEmail: ${e.email}\nPhone: ${e.phone ?? "-"}\nCompany: ${e.company ?? "-"}\nPlan: ${e.plan_interest ?? "-"}\n\n${e.message}`,
      idempotencyKey: `enquiry-${id}`,
    });
  });
}

async function maintenance(_job: Job) {
  void _job;
  const e = env();
  await withServiceTx(async (tx) => {
    const reclaimed = await reclaimStaleJobs(tx, e.JOB_LEASE_SECONDS);
    const keys = await tx`delete from app.idempotency_keys where expires_at < now() returning key`;
    const jobs = await tx`delete from app.jobs where status in ('succeeded', 'cancelled') and completed_at < now() - interval '7 days' returning id`;
    const oldJobs = await tx`delete from app.jobs where status in ('dead', 'failed') and completed_at < now() - interval '30 days' returning id`;
    const convs = await tx`
      delete from app.conversations
      where last_message_at < now() - (${e.CONVERSATION_RETENTION_DAYS}::int * interval '1 day') returning id`;
    const invites = await tx`delete from app.tenant_invitations where expires_at < now() - interval '30 days' returning id`;
    logger.info(
      {
        reclaimed,
        idempotencyKeys: keys.length,
        jobsPurged: jobs.length + oldJobs.length,
        conversationsPurged: convs.length,
        invitationsPurged: invites.length,
      },
      "maintenance_completed",
    );
  });
}

export const handlers: Record<string, JobHandler> = {
  "document.ingest": ingestDocument,
  "workflow.trigger": handleTrigger,
  "workflow.step": handleStep,
  "notification.send": deliverOutbound,
  "notification.new_lead": notifyNewLead,
  "notification.invite": sendInvite,
  "notification.enquiry": notifyEnquiry,
  "maintenance.cleanup": maintenance,
  "whatsapp.reply": whatsappReply,
  "whatsapp.send_text": whatsappSendText,
  "appointment.reminder": appointmentReminder,
  "test.noop": async () => {},
  "test.fail": async (job) => {
    if (job.payload.permanent) throw new PermanentJobError("permanent test failure");
    throw new Error("transient test failure");
  },
};
