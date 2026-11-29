import { env } from "../config/env";
import { withServiceTx, type Db } from "../db/client";
import { PermanentJobError, enqueueJob, type Job } from "../jobs/queue";
import { UpstreamError } from "../resilience";
import { emailProvider } from "./email";
import { textToHtml } from "./templates";
import { whatsAppProvider } from "./whatsapp";

/**
 * Outbound messages are written to app.outbound_messages first (in the same
 * transaction as whatever caused them) and delivered by the `notification.send` job.
 * This gives retries, an audit trail and a per-message status in the dashboard.
 */
export interface QueueEmailInput {
  tenantId: string;
  to: string;
  subject: string;
  body: string;
  leadId?: string | null;
  workflowRunId?: string | null;
  idempotencyKey: string;
}

export async function queueEmail(tx: Db, m: QueueEmailInput): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into app.outbound_messages (tenant_id, channel, to_address, subject, body, lead_id, workflow_run_id)
    values (${m.tenantId}, 'email', ${m.to}, ${m.subject.slice(0, 300)}, ${m.body.slice(0, 20000)},
            ${m.leadId ?? null}, ${m.workflowRunId ?? null})
    returning id`;
  await enqueueJob(tx, {
    tenantId: m.tenantId,
    type: "notification.send",
    payload: { outboundId: row.id },
    idempotencyKey: `send:${m.idempotencyKey}`,
    maxAttempts: 6,
  });
  return row.id;
}

export async function queueWhatsApp(
  tx: Db,
  m: {
    tenantId: string;
    to: string;
    templateName: string;
    languageCode: string;
    params: string[];
    leadId?: string | null;
    workflowRunId?: string | null;
    idempotencyKey: string;
  },
): Promise<string> {
  const [row] = await tx<{ id: string }[]>`
    insert into app.outbound_messages (tenant_id, channel, to_address, body, template_name, template_params,
                                       lead_id, workflow_run_id)
    values (${m.tenantId}, 'whatsapp', ${m.to}, ${`[template ${m.templateName}/${m.languageCode}]`}, ${m.templateName},
            ${JSON.stringify({ languageCode: m.languageCode, params: m.params })}::jsonb,
            ${m.leadId ?? null}, ${m.workflowRunId ?? null})
    returning id`;
  await enqueueJob(tx, {
    tenantId: m.tenantId,
    type: "notification.send",
    payload: { outboundId: row.id },
    idempotencyKey: `send:${m.idempotencyKey}`,
    maxAttempts: 6,
  });
  return row.id;
}

interface OutboundRow {
  id: string;
  tenant_id: string;
  channel: "email" | "whatsapp";
  to_address: string;
  subject: string | null;
  body: string;
  template_name: string | null;
  template_params: { languageCode?: string; params?: string[] };
  status: string;
  attempts: number;
  lead_id: string | null;
  tenant_name: string;
}

export async function deliverOutbound(job: Job): Promise<void> {
  const id = String(job.payload.outboundId ?? "");
  const msg = await withServiceTx(async (tx) => {
    const rows = await tx<OutboundRow[]>`
      update app.outbound_messages o set status = 'sending', attempts = o.attempts + 1
      from app.tenants t
      where o.id = ${id} and o.tenant_id = ${job.tenant_id} and t.id = o.tenant_id
        and o.status in ('queued', 'sending')
      returning o.id, o.tenant_id, o.channel, o.to_address, o.subject, o.body, o.template_name, o.template_params,
                o.status, o.attempts, o.lead_id, t.name as tenant_name`;
    return rows[0] ?? null;
  });
  // Already sent/failed/skipped (e.g. job re-delivered): nothing to do.
  if (!msg) return;

  const finish = async (status: "sent" | "failed" | "skipped", fields: { providerMessageId?: string; provider?: string; error?: string }) => {
    await withServiceTx(async (tx) => {
      await tx`
        update app.outbound_messages set status = ${status}, provider = ${fields.provider ?? null},
          provider_message_id = ${fields.providerMessageId ?? null}, error = ${fields.error?.slice(0, 1000) ?? null},
          sent_at = ${status === "sent" ? new Date() : null}
        where id = ${msg.id}`;
      if (msg.lead_id) {
        const type =
          msg.channel === "email"
            ? status === "failed" ? "email_failed" : "email_sent"
            : status === "failed" ? "whatsapp_failed" : "whatsapp_sent";
        const note =
          status === "sent"
            ? `${msg.channel === "email" ? `Email "${msg.subject ?? ""}"` : `WhatsApp template ${msg.template_name}`} sent to ${msg.to_address}`
            : status === "skipped"
              ? `${msg.channel === "email" ? "Email" : "WhatsApp message"} not delivered: ${fields.error ?? "provider disabled"}`
              : `${msg.channel === "email" ? "Email" : "WhatsApp message"} failed: ${fields.error ?? "unknown error"}`;
        await tx`insert into app.activities (tenant_id, lead_id, type, body, metadata)
                 values (${msg.tenant_id}, ${msg.lead_id}, ${type}, ${note.slice(0, 5000)},
                         ${JSON.stringify({ outboundId: msg.id, status })}::jsonb)`;
      }
      if (status === "sent") {
        await tx`
          insert into app.usage_counters (tenant_id, period, metric, value)
          values (${msg.tenant_id}, to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM'),
                  ${msg.channel === "email" ? "emails" : "whatsapp"}, 1)
          on conflict (tenant_id, period, metric) do update set value = app.usage_counters.value + 1`;
      }
    });
  };

  try {
    if (msg.channel === "email") {
      const p = emailProvider();
      const res = await p.send({
        to: msg.to_address,
        subject: msg.subject ?? "",
        text: msg.body,
        html: textToHtml(msg.body, `Sent by ${msg.tenant_name}`),
        idempotencyKey: `outbound-${msg.id}`,
      });
      await finish(res.delivered ? "sent" : "skipped", {
        provider: p.name,
        providerMessageId: res.providerMessageId,
        error: res.delivered ? undefined : `${p.name} provider does not deliver email (development mode)`,
      });
    } else {
      const p = whatsAppProvider();
      if (!p) {
        await finish("skipped", { error: "WhatsApp is not configured" });
        return;
      }
      const res = await p.sendTemplate({
        to: msg.to_address,
        templateName: msg.template_name ?? "",
        languageCode: msg.template_params.languageCode ?? "en",
        bodyParams: msg.template_params.params ?? [],
        idempotencyKey: `outbound-${msg.id}`,
      });
      await finish(res.delivered ? "sent" : "skipped", {
        provider: p.name,
        providerMessageId: res.providerMessageId,
        error: res.delivered ? undefined : "mock WhatsApp provider (development mode): not delivered",
      });
    }
  } catch (err) {
    const permanent = err instanceof UpstreamError && !err.retryable;
    if (permanent || job.attempts >= job.max_attempts) {
      await finish("failed", { error: (err as Error).message });
      if (permanent) throw new PermanentJobError((err as Error).message);
      throw err;
    }
    // Leave as 'sending' -> job retry re-claims it (status filter includes 'sending').
    throw err;
  }
}

export function dashboardLink(path: string): string {
  return new URL(path, env().APP_URL).toString();
}
