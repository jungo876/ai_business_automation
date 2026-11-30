import { withServiceTx, jsonb, type Db } from "../db/client";
import { enqueueJob } from "../jobs/queue";
import { logger } from "../observability/logger";
import type { PlanLimits } from "@/lib/types";

/**
 * Two-way WhatsApp (Meta Cloud API) inbound handling.
 *
 * Each business connects one or more WhatsApp phone numbers (app.channel_accounts maps
 * Meta's phone_number_id -> tenant). An inbound message:
 *   1. is stored once (Meta retries webhooks; messages.external_id = wamid is unique),
 *   2. joins the customer's open WhatsApp conversation (one per customer), shown in the
 *      shared Inbox,
 *   3. is linked to a lead (found by phone, else created with source "whatsapp"),
 *   4. gets an AI reply via the `whatsapp.reply` job while the conversation is in bot
 *      mode; in human mode it simply waits for staff in the Inbox.
 */
export interface InboundWhatsAppMessage {
  phoneNumberId: string;
  from: string; // WhatsApp id (digits, country code first)
  profileName: string | null;
  id: string; // wamid
  text: string;
  timestamp: number | null;
}

type WebhookPayload = {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: { phone_number_id?: string };
        contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
        messages?: Array<{
          id?: string;
          from?: string;
          timestamp?: string;
          type?: string;
          text?: { body?: string };
          button?: { text?: string };
          interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } };
        }>;
      };
    }>;
  }>;
};

const NON_TEXT_LABEL: Record<string, string> = {
  image: "[Customer sent an image]",
  audio: "[Customer sent a voice note]",
  video: "[Customer sent a video]",
  document: "[Customer sent a document]",
  sticker: "[Customer sent a sticker]",
  location: "[Customer shared a location]",
  contacts: "[Customer shared a contact]",
};

export function parseInboundMessages(payload: unknown): InboundWhatsAppMessage[] {
  const out: InboundWhatsAppMessage[] = [];
  const p = payload as WebhookPayload;
  for (const entry of p?.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const v = change.value;
      const phoneNumberId = v?.metadata?.phone_number_id;
      if (!phoneNumberId || !v?.messages) continue;
      for (const m of v.messages) {
        if (!m.id || !m.from || !/^\d{6,20}$/.test(m.from)) continue;
        const text =
          m.text?.body ??
          m.button?.text ??
          m.interactive?.button_reply?.title ??
          m.interactive?.list_reply?.title ??
          NON_TEXT_LABEL[m.type ?? ""] ??
          "[Unsupported message type]";
        const contact = v.contacts?.find((c) => c.wa_id === m.from);
        out.push({
          phoneNumberId,
          from: m.from,
          profileName: contact?.profile?.name?.slice(0, 120) ?? null,
          id: m.id.slice(0, 200),
          text: text.slice(0, 4000),
          timestamp: m.timestamp ? Number(m.timestamp) : null,
        });
      }
    }
  }
  return out;
}

export interface InboundResult {
  tenantId: string;
  conversationId: string;
  messageId: string | null; // null = duplicate delivery
  leadId: string | null;
  botReplyQueued: boolean;
}

async function linkLead(
  tx: Db,
  tenantId: string,
  limits: PlanLimits,
  phone: string,
  name: string,
  firstText: string,
): Promise<string | null> {
  const existing = await tx<{ id: string }[]>`
    select id from app.leads where tenant_id = ${tenantId} and phone = ${phone} and deleted_at is null
    order by created_at desc limit 1`;
  if (existing[0]) return existing[0].id;
  // Respect the plan's monthly lead quota; over quota we still keep the conversation.
  const [q] = await tx<{ v: string }[]>`
    select app.consume_quota(${tenantId}, 'leads', 1, ${limits.leads_per_month ?? null})::text as v`;
  if (Number(q.v) < 0) return null;
  const [lead] = await tx<{ id: string }[]>`
    insert into app.leads (tenant_id, name, phone, message, source, status)
    values (${tenantId}, ${name}, ${phone}, ${firstText.slice(0, 2000)}, 'whatsapp', 'new')
    returning id`;
  await tx`insert into app.activities (tenant_id, lead_id, type, body)
           values (${tenantId}, ${lead.id}, 'created', 'Started a WhatsApp conversation')`;
  const eventId = `lead.created:${lead.id}:wa`;
  await enqueueJob(tx, { tenantId, type: "workflow.trigger", payload: { event: "lead.created", leadId: lead.id, eventId }, idempotencyKey: `wf:${eventId}` });
  await enqueueJob(tx, { tenantId, type: "notification.new_lead", payload: { leadId: lead.id }, idempotencyKey: `newlead:${lead.id}` });
  return lead.id;
}

export async function handleInboundMessage(msg: InboundWhatsAppMessage): Promise<InboundResult | null> {
  return withServiceTx(async (tx) => {
    const [acct] = await tx<{ tenant_id: string; bot_enabled: boolean; status: string; limits: PlanLimits }[]>`
      select a.tenant_id, a.bot_enabled, t.status, p.limits
      from app.channel_accounts a
      join app.tenants t on t.id = a.tenant_id and t.deleted_at is null
      join app.plans p on p.id = t.plan_id
      where a.channel = 'whatsapp' and a.external_id = ${msg.phoneNumberId} and a.is_active`;
    if (!acct) {
      logger.warn({ phoneNumberId: msg.phoneNumberId }, "whatsapp_inbound_unknown_number");
      return null;
    }
    if (!["trial", "active", "past_due"].includes(acct.status)) return null;
    const tenantId = acct.tenant_id;
    const phone = `+${msg.from}`;
    const name = msg.profileName ?? phone;

    // One open conversation per customer (unique index); lock it for this update.
    let [conv] = await tx<{ id: string; mode: string; lead_id: string | null }[]>`
      select id, mode, lead_id from app.conversations
      where tenant_id = ${tenantId} and channel = 'whatsapp' and visitor_id = ${msg.from} and status = 'open'
      for update`;
    if (!conv) {
      [conv] = await tx<{ id: string; mode: string; lead_id: string | null }[]>`
        insert into app.conversations (tenant_id, channel, visitor_id, title, contact_name, contact_phone, mode)
        values (${tenantId}, 'whatsapp', ${msg.from}, ${msg.text.slice(0, 120)}, ${name}, ${phone},
                ${acct.bot_enabled ? "bot" : "human"})
        on conflict (tenant_id, visitor_id) where channel = 'whatsapp' and status = 'open'
          do update set last_message_at = now()
        returning id, mode, lead_id`;
    }

    const inserted = await tx<{ id: string }[]>`
      insert into app.messages (tenant_id, conversation_id, role, content, external_id, outcome, sources)
      values (${tenantId}, ${conv.id}, 'user', ${msg.text}, ${msg.id}, 'human', ${jsonb([])})
      on conflict (tenant_id, external_id) where external_id is not null do nothing
      returning id`;
    if (!inserted[0]) return { tenantId, conversationId: conv.id, messageId: null, leadId: conv.lead_id, botReplyQueued: false };

    const leadId = conv.lead_id ?? (await linkLead(tx, tenantId, acct.limits ?? {}, phone, name, msg.text));
    if (leadId) {
      await tx`insert into app.activities (tenant_id, lead_id, type, body, metadata)
               values (${tenantId}, ${leadId}, 'whatsapp_received', ${msg.text.slice(0, 1000)},
                       ${jsonb({ conversationId: conv.id })})`;
    }
    await tx`
      update app.conversations set
        message_count = message_count + 1, last_message_at = now(), last_customer_message_at = now(),
        unread_count = unread_count + 1, contact_name = coalesce(${msg.profileName}, contact_name),
        lead_id = coalesce(lead_id, ${leadId})
      where id = ${conv.id}`;

    let botReplyQueued = false;
    if (conv.mode === "bot") {
      const id = await enqueueJob(tx, {
        tenantId,
        type: "whatsapp.reply",
        payload: { conversationId: conv.id, messageId: inserted[0].id },
        idempotencyKey: `wareply:${msg.id}`,
        priority: 20, // customers are waiting: ahead of bulk work
      });
      botReplyQueued = id !== null;
    }
    return { tenantId, conversationId: conv.id, messageId: inserted[0].id, leadId, botReplyQueued };
  });
}
