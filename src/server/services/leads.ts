import type { z } from "zod";
import { withServiceTx, withUserTx, type Db, jsonb } from "../db/client";
import { badRequest, notFound } from "../http/errors";
import { enqueueJob } from "../jobs/queue";
import { audit } from "./audit";
import { consumeQuota, decodeCursor, encodeCursor, type Actor } from "./context";
import type { Activity, Lead, LeadSource, LeadStatus, Page, PlanLimits } from "@/lib/types";
import { LEAD_STATUSES } from "@/lib/types";
import type {
  leadCreateSchema,
  leadListQuerySchema,
  leadUpdateSchema,
  noteSchema,
  publicLeadSchema,
} from "@/lib/validation";

type LeadCreate = z.infer<typeof leadCreateSchema>;
type LeadUpdate = z.infer<typeof leadUpdateSchema>;
type LeadListQuery = z.infer<typeof leadListQuerySchema>;

interface LeadRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  message: string | null;
  source: LeadSource;
  status: LeadStatus;
  deal_value: string | null;
  tags: string[];
  assigned_to: string | null;
  assignee_name: string | null;
  customer_id: string | null;
  consent_marketing: boolean;
  last_activity_at: Date;
  created_at: Date;
  updated_at: Date;
}

export function mapLead(r: LeadRow): Lead {
  return {
    id: r.id,
    name: r.name,
    email: r.email,
    phone: r.phone,
    company: r.company,
    message: r.message,
    source: r.source,
    status: r.status,
    dealValue: r.deal_value === null ? null : Number(r.deal_value),
    tags: r.tags ?? [],
    assignedTo: r.assigned_to,
    assigneeName: r.assignee_name ?? null,
    customerId: r.customer_id,
    consentMarketing: r.consent_marketing,
    lastActivityAt: r.last_activity_at.toISOString(),
    createdAt: r.created_at.toISOString(),
    updatedAt: r.updated_at.toISOString(),
  };
}

const LEAD_COLUMNS = (db: Db) => db`
  l.id, l.name, l.email, l.phone, l.company, l.message, l.source, l.status, l.deal_value::text,
  l.tags, l.assigned_to, p.full_name as assignee_name, l.customer_id, l.consent_marketing,
  l.last_activity_at, l.created_at, l.updated_at`;

const SEARCH_EXPR = (db: Db) =>
  db`(coalesce(l.name, '') || ' ' || coalesce(l.email, '') || ' ' || coalesce(l.phone, '') || ' ' || coalesce(l.company, ''))`;

/** Escape LIKE wildcards so user input is matched literally. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

export async function listLeads(actor: Actor, query: LeadListQuery): Promise<Page<Lead>> {
  const cursor = decodeCursor(query.cursor);
  if (query.cursor && !cursor) throw badRequest("Invalid cursor");
  const limit = query.limit;

  const rows = await withUserTx(actor.user, (tx) => tx<LeadRow[]>`
    select ${LEAD_COLUMNS(tx)}
    from app.leads l
    left join app.profiles p on p.user_id = l.assigned_to
    where l.tenant_id = ${actor.tenantId}
      and l.deleted_at is null
      ${query.status ? tx`and l.status = ${query.status}` : tx``}
      ${query.source ? tx`and l.source = ${query.source}` : tx``}
      ${query.assignedTo ? tx`and l.assigned_to = ${query.assignedTo}` : tx``}
      ${query.q ? tx`and ${SEARCH_EXPR(tx)} ilike ${likePattern(query.q)}` : tx``}
      ${cursor ? tx`and (l.created_at, l.id) < (${cursor.createdAt}::timestamptz, ${cursor.id}::uuid)` : tx``}
    order by l.created_at desc, l.id desc
    limit ${limit + 1}`);

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    items: page.map(mapLead),
    nextCursor: hasMore && last ? encodeCursor(last.created_at, last.id) : null,
  };
}

export async function pipeline(actor: Actor, perColumn = 50): Promise<Record<LeadStatus, Lead[]>> {
  const rows = await withUserTx(actor.user, (tx) => tx<(LeadRow & { rn: number })[]>`
    select * from (
      select ${LEAD_COLUMNS(tx)},
             row_number() over (partition by l.status order by l.last_activity_at desc) as rn
      from app.leads l
      left join app.profiles p on p.user_id = l.assigned_to
      where l.tenant_id = ${actor.tenantId} and l.deleted_at is null
    ) x where rn <= ${perColumn}`);
  const out = Object.fromEntries(LEAD_STATUSES.map((s) => [s, [] as Lead[]])) as Record<LeadStatus, Lead[]>;
  for (const r of rows) out[r.status].push(mapLead(r));
  return out;
}

async function loadLead(tx: Db, tenantId: string, id: string, lock = false): Promise<LeadRow> {
  const rows = await tx<LeadRow[]>`
    select ${LEAD_COLUMNS(tx)}
    from app.leads l
    left join app.profiles p on p.user_id = l.assigned_to
    where l.tenant_id = ${tenantId} and l.id = ${id} and l.deleted_at is null
    ${lock ? tx`for update of l` : tx``}`;
  if (!rows[0]) throw notFound("Lead");
  return rows[0];
}

export async function listActivities(tx: Db, tenantId: string, leadId: string, limit = 100): Promise<Activity[]> {
  const rows = await tx<
    { id: string; type: string; body: string; metadata: Record<string, unknown>; actor_name: string | null; created_at: Date }[]
  >`
    select a.id, a.type, a.body, a.metadata, p.full_name as actor_name, a.created_at
    from app.activities a
    left join app.profiles p on p.user_id = a.actor_user_id
    where a.tenant_id = ${tenantId} and a.lead_id = ${leadId}
    order by a.created_at desc
    limit ${limit}`;
  return rows.map((r) => ({
    id: r.id,
    type: r.type,
    body: r.body,
    metadata: r.metadata,
    actorName: r.actor_name,
    createdAt: r.created_at.toISOString(),
  }));
}

export async function getLead(actor: Actor, id: string): Promise<{ lead: Lead; activities: Activity[] }> {
  return withUserTx(actor.user, async (tx) => {
    const row = await loadLead(tx, actor.tenantId, id);
    return { lead: mapLead(row), activities: await listActivities(tx, actor.tenantId, id) };
  });
}

async function assertAssignable(tx: Db, tenantId: string, userId: string | null | undefined) {
  if (!userId) return;
  const rows = await tx`select 1 from app.tenant_members where tenant_id = ${tenantId} and user_id = ${userId}`;
  if (rows.length === 0) throw badRequest("Assignee must be a member of this business");
}

async function addActivity(
  tx: Db,
  a: { tenantId: string; leadId?: string | null; customerId?: string | null; actorUserId: string | null; type: string; body?: string; metadata?: Record<string, unknown> },
) {
  await tx`
    insert into app.activities (tenant_id, lead_id, customer_id, actor_user_id, type, body, metadata)
    values (${a.tenantId}, ${a.leadId ?? null}, ${a.customerId ?? null}, ${a.actorUserId}, ${a.type},
            ${a.body ?? ""}, ${jsonb(a.metadata ?? {})})`;
}

/** Enqueue automation for a lead event, in the caller's transaction (outbox). */
async function emitLeadEvent(
  tx: Db,
  tenantId: string,
  event: "lead.created" | "lead.status_changed",
  leadId: string,
  extra: Record<string, unknown> = {},
) {
  const eventId = `${event}:${leadId}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
  await enqueueJob(tx, {
    tenantId,
    type: "workflow.trigger",
    payload: { event, leadId, eventId, ...extra },
    idempotencyKey: `wf:${eventId}`,
  });
  if (event === "lead.created") {
    await enqueueJob(tx, {
      tenantId,
      type: "notification.new_lead",
      payload: { leadId },
      idempotencyKey: `newlead:${leadId}`,
    });
  }
}

interface InsertLeadInput {
  tenantId: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  message: string | null;
  source: LeadSource;
  status: LeadStatus;
  dealValue?: number | null;
  tags: string[];
  assignedTo?: string | null;
  consentMarketing: boolean;
  utm?: Record<string, string>;
}

async function insertLead(tx: Db, input: InsertLeadInput): Promise<LeadRow> {
  const [row] = await tx<{ id: string }[]>`
    insert into app.leads (tenant_id, name, email, phone, company, message, source, status, deal_value,
                           tags, assigned_to, consent_marketing, utm)
    values (${input.tenantId}, ${input.name}, ${input.email}, ${input.phone}, ${input.company}, ${input.message},
            ${input.source}, ${input.status}, ${input.dealValue ?? null}, ${input.tags}::text[],
            ${input.assignedTo ?? null}, ${input.consentMarketing}, ${jsonb(input.utm ?? {})})
    returning id`;
  return loadLead(tx, input.tenantId, row.id);
}

export async function createLead(actor: Actor, input: LeadCreate): Promise<Lead> {
  return withUserTx(actor.user, async (tx) => {
    await assertAssignable(tx, actor.tenantId, input.assignedTo);
    await consumeQuota(
      tx,
      actor.tenantId,
      "leads",
      1,
      actor.limits.leads_per_month,
      "Your plan's monthly lead limit has been reached. Upgrade to add more leads.",
    );
    const row = await insertLead(tx, { ...input, tenantId: actor.tenantId });
    await addActivity(tx, { tenantId: actor.tenantId, leadId: row.id, actorUserId: actor.user.userId, type: "created", body: `Lead added (${input.source})` });
    await emitLeadEvent(tx, actor.tenantId, "lead.created", row.id);
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "lead.create",
      entityType: "lead",
      entityId: row.id,
      ipHash: actor.ipHash,
    });
    return mapLead(row);
  });
}

export async function updateLead(actor: Actor, id: string, patch: LeadUpdate): Promise<Lead> {
  return withUserTx(actor.user, async (tx) => {
    const before = await loadLead(tx, actor.tenantId, id, true);
    if (patch.assignedTo !== undefined) await assertAssignable(tx, actor.tenantId, patch.assignedTo);

    await tx`
      update app.leads set
        name = ${patch.name ?? before.name},
        email = ${patch.email !== undefined ? patch.email : before.email},
        phone = ${patch.phone !== undefined ? patch.phone : before.phone},
        company = ${patch.company !== undefined ? patch.company : before.company},
        message = ${patch.message !== undefined ? patch.message : before.message},
        status = ${patch.status ?? before.status},
        deal_value = ${patch.dealValue !== undefined ? patch.dealValue : before.deal_value},
        tags = ${patch.tags ?? before.tags}::text[],
        assigned_to = ${patch.assignedTo !== undefined ? patch.assignedTo : before.assigned_to}
      where tenant_id = ${actor.tenantId} and id = ${id}`;

    const changed: string[] = Object.keys(patch);
    if (patch.status && patch.status !== before.status) {
      await addActivity(tx, {
        tenantId: actor.tenantId,
        leadId: id,
        actorUserId: actor.user.userId,
        type: "status_change",
        body: `Status changed from ${before.status} to ${patch.status}`,
        metadata: { from: before.status, to: patch.status },
      });
      await emitLeadEvent(tx, actor.tenantId, "lead.status_changed", id, { fromStatus: before.status, toStatus: patch.status });
    }
    if (patch.assignedTo !== undefined && patch.assignedTo !== before.assigned_to) {
      await addActivity(tx, {
        tenantId: actor.tenantId,
        leadId: id,
        actorUserId: actor.user.userId,
        type: "assigned",
        body: patch.assignedTo ? "Lead assigned" : "Lead unassigned",
        metadata: { assignedTo: patch.assignedTo },
      });
    }
    const otherFields = changed.filter((k) => k !== "status" && k !== "assignedTo");
    if (otherFields.length) {
      await addActivity(tx, {
        tenantId: actor.tenantId,
        leadId: id,
        actorUserId: actor.user.userId,
        type: "updated",
        body: `Updated ${otherFields.join(", ")}`,
        metadata: { fields: otherFields },
      });
    }
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "lead.update",
      entityType: "lead",
      entityId: id,
      ipHash: actor.ipHash,
      metadata: { fields: changed },
    });
    return mapLead(await loadLead(tx, actor.tenantId, id));
  });
}

export async function deleteLead(actor: Actor, id: string): Promise<void> {
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`
      update app.leads set deleted_at = now()
      where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null returning id`;
    if (rows.length === 0) throw notFound("Lead");
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "lead.delete",
      entityType: "lead",
      entityId: id,
      ipHash: actor.ipHash,
    });
  });
}

export async function addNote(actor: Actor, leadId: string, input: z.infer<typeof noteSchema>): Promise<Activity[]> {
  return withUserTx(actor.user, async (tx) => {
    await loadLead(tx, actor.tenantId, leadId);
    await addActivity(tx, { tenantId: actor.tenantId, leadId, actorUserId: actor.user.userId, type: input.type, body: input.body });
    return listActivities(tx, actor.tenantId, leadId);
  });
}

export async function convertLeadToCustomer(actor: Actor, leadId: string): Promise<{ customerId: string }> {
  return withUserTx(actor.user, async (tx) => {
    const lead = await loadLead(tx, actor.tenantId, leadId, true);
    if (lead.customer_id) return { customerId: lead.customer_id };
    const [c] = await tx<{ id: string }[]>`
      insert into app.customers (tenant_id, name, email, phone, company, tags, lifetime_value, lead_id)
      values (${actor.tenantId}, ${lead.name}, ${lead.email}, ${lead.phone}, ${lead.company}, ${lead.tags}::text[],
              ${lead.deal_value ?? 0}, ${lead.id})
      returning id`;
    await tx`update app.leads set customer_id = ${c.id}, status = 'won' where tenant_id = ${actor.tenantId} and id = ${leadId}`;
    await addActivity(tx, { tenantId: actor.tenantId, leadId, customerId: c.id, actorUserId: actor.user.userId, type: "converted", body: "Converted to customer" });
    if (lead.status !== "won") {
      await emitLeadEvent(tx, actor.tenantId, "lead.status_changed", leadId, { fromStatus: lead.status, toStatus: "won" });
    }
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "lead.convert",
      entityType: "lead",
      entityId: leadId,
      ipHash: actor.ipHash,
      metadata: { customerId: c.id },
    });
    return { customerId: c.id };
  });
}

// ---------------------------------------------------------------------------
// Public lead capture (website form / chatbot widget). Runs in SERVICE context:
// every statement is explicitly scoped by the tenant resolved from the widget key.
// ---------------------------------------------------------------------------
export interface PublicTenant {
  id: string;
  name: string;
  limits: PlanLimits;
  status: string;
}

export async function createPublicLead(
  tenant: PublicTenant,
  input: z.infer<typeof publicLeadSchema>,
  source: "website_form" | "chatbot",
  ipHash: string,
): Promise<{ leadId: string; duplicate: boolean }> {
  return withServiceTx(async (tx) => {
    // De-duplicate repeat submissions from the same person within 24 hours.
    const dup = await tx<{ id: string }[]>`
      select id from app.leads
      where tenant_id = ${tenant.id} and deleted_at is null and created_at > now() - interval '24 hours'
        and ((${input.email}::text is not null and lower(email) = lower(${input.email}::text))
          or (${input.phone}::text is not null and phone = ${input.phone}::text))
      order by created_at desc limit 1`;
    if (dup[0]) {
      // Anyone who knows a lead's email/phone could resubmit, so cap these timeline
      // entries and truncate the text to limit spam on existing leads.
      const [{ n }] = await tx<{ n: number }[]>`
        select count(*)::int as n from app.activities
        where tenant_id = ${tenant.id} and lead_id = ${dup[0].id} and type = 'duplicate_submission'
          and created_at > now() - interval '24 hours'`;
      if (n < 3) {
        await addActivity(tx, {
          tenantId: tenant.id,
          leadId: dup[0].id,
          actorUserId: null,
          type: "duplicate_submission",
          body: (input.message ?? "Submitted the form again").slice(0, 500),
          metadata: { source },
        });
      }
      return { leadId: dup[0].id, duplicate: true };
    }

    await consumeQuota(tx, tenant.id, "leads", 1, tenant.limits.leads_per_month, "This business cannot accept new enquiries right now.");
    const row = await insertLead(tx, {
      tenantId: tenant.id,
      name: input.name,
      email: input.email,
      phone: input.phone,
      company: input.company,
      message: input.message,
      source,
      status: "new",
      tags: [],
      consentMarketing: input.consentMarketing,
      utm: input.utm,
    });
    await addActivity(tx, { tenantId: tenant.id, leadId: row.id, actorUserId: null, type: "created", body: `Captured via ${source === "chatbot" ? "chatbot" : "website form"}` });
    if (input.conversationId) {
      await tx`update app.conversations set lead_id = ${row.id}
               where tenant_id = ${tenant.id} and id = ${input.conversationId} and lead_id is null`;
    }
    await emitLeadEvent(tx, tenant.id, "lead.created", row.id);
    await audit(tx, {
      tenantId: tenant.id,
      actorUserId: null,
      actorType: "public",
      action: "lead.capture",
      entityType: "lead",
      entityId: row.id,
      ipHash,
      metadata: { source },
    });
    return { leadId: row.id, duplicate: false };
  });
}
