import type { z } from "zod";
import { withServiceTx, withUserTx, jsonb, type Db } from "../db/client";
import { badRequest, notFound } from "../http/errors";
import { enqueueJob, type Job } from "../jobs/queue";
import { queueEmail, queueWhatsApp } from "../notifications/outbound";
import { audit } from "./audit";
import { assertCanManage, type Actor } from "./context";
import type { PlanLimits } from "@/lib/types";
import type { appointmentSchema, appointmentUpdateSchema } from "@/lib/validation";

export interface Appointment {
  id: string;
  leadId: string | null;
  title: string;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  startsAt: string;
  durationMinutes: number;
  status: "scheduled" | "completed" | "cancelled" | "no_show";
  notes: string | null;
  assignedTo: string | null;
  assigneeName: string | null;
  reminderSentAt: string | null;
}

interface Row {
  id: string; lead_id: string | null; title: string; customer_name: string; customer_phone: string | null;
  customer_email: string | null; starts_at: Date; duration_minutes: number; status: Appointment["status"];
  notes: string | null; assigned_to: string | null; assignee_name: string | null; reminder_sent_at: Date | null;
}

const map = (r: Row): Appointment => ({
  id: r.id,
  leadId: r.lead_id,
  title: r.title,
  customerName: r.customer_name,
  customerPhone: r.customer_phone,
  customerEmail: r.customer_email,
  startsAt: r.starts_at.toISOString(),
  durationMinutes: r.duration_minutes,
  status: r.status,
  notes: r.notes,
  assignedTo: r.assigned_to,
  assigneeName: r.assignee_name,
  reminderSentAt: r.reminder_sent_at?.toISOString() ?? null,
});

const SELECT = (db: Db) => db`
  a.id, a.lead_id, a.title, a.customer_name, a.customer_phone, a.customer_email, a.starts_at, a.duration_minutes,
  a.status, a.notes, a.assigned_to, p.full_name as assignee_name, a.reminder_sent_at`;

export const REMINDER_LEAD_MS = 24 * 60 * 60 * 1000;

async function scheduleReminder(tx: Db, tenantId: string, a: { id: string; starts_at: Date }) {
  const delayMs = a.starts_at.getTime() - Date.now() - REMINDER_LEAD_MS;
  // Appointment within 24h: remind in a few minutes (unless it starts within the hour).
  const effective = delayMs > 0 ? delayMs : a.starts_at.getTime() - Date.now() > 60 * 60 * 1000 ? 5 * 60 * 1000 : null;
  if (effective === null) return;
  await enqueueJob(tx, {
    tenantId,
    type: "appointment.reminder",
    payload: { appointmentId: a.id, startsAt: a.starts_at.toISOString() },
    delayMs: effective,
    idempotencyKey: `apptrem:${a.id}:${a.starts_at.toISOString()}`,
  });
}

export async function listAppointments(actor: Actor, range: { from: Date; to: Date }): Promise<Appointment[]> {
  const rows = await withUserTx(actor.user, (tx) => tx<Row[]>`
    select ${SELECT(tx)} from app.appointments a left join app.profiles p on p.user_id = a.assigned_to
    where a.tenant_id = ${actor.tenantId} and a.starts_at >= ${range.from.toISOString()}::timestamptz
      and a.starts_at < ${range.to.toISOString()}::timestamptz
    order by a.starts_at asc limit 500`);
  return rows.map(map);
}

export async function createAppointment(actor: Actor, input: z.infer<typeof appointmentSchema>): Promise<Appointment> {
  return withUserTx(actor.user, async (tx) => {
    let name = input.customerName ?? null;
    let phone = input.customerPhone ?? null;
    let email = input.customerEmail ?? null;
    if (input.leadId) {
      const [l] = await tx<{ name: string; phone: string | null; email: string | null }[]>`
        select name, phone, email from app.leads where tenant_id = ${actor.tenantId} and id = ${input.leadId} and deleted_at is null`;
      if (!l) throw notFound("Lead");
      name = name ?? l.name;
      phone = phone ?? l.phone;
      email = email ?? l.email;
    }
    if (!name) throw badRequest("Customer name is required");
    if (input.assignedTo) {
      const ok = await tx`select 1 from app.tenant_members where tenant_id = ${actor.tenantId} and user_id = ${input.assignedTo}`;
      if (!ok.length) throw badRequest("Assignee must be a member of this business");
    }
    const [row] = await tx<{ id: string; starts_at: Date }[]>`
      insert into app.appointments (tenant_id, lead_id, title, customer_name, customer_phone, customer_email, starts_at,
                                    duration_minutes, notes, assigned_to, created_by)
      values (${actor.tenantId}, ${input.leadId ?? null}, ${input.title}, ${name}, ${phone}, ${email},
              ${input.startsAt}::timestamptz, ${input.durationMinutes}, ${input.notes ?? null}, ${input.assignedTo ?? null},
              ${actor.user.userId})
      returning id, starts_at`;
    if (input.leadId) {
      await tx`insert into app.activities (tenant_id, lead_id, actor_user_id, type, body, metadata)
               values (${actor.tenantId}, ${input.leadId}, ${actor.user.userId}, 'appointment',
                       ${`Appointment booked: ${input.title}`}, ${jsonb({ appointmentId: row.id, startsAt: row.starts_at.toISOString() })})`;
    }
    await scheduleReminder(tx, actor.tenantId, row);
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "appointment.create", entityType: "appointment", entityId: row.id, ipHash: actor.ipHash });
    const [full] = await tx<Row[]>`select ${SELECT(tx)} from app.appointments a left join app.profiles p on p.user_id = a.assigned_to where a.id = ${row.id}`;
    return map(full);
  });
}

export async function updateAppointment(actor: Actor, id: string, patch: z.infer<typeof appointmentUpdateSchema>): Promise<Appointment> {
  return withUserTx(actor.user, async (tx) => {
    const [cur] = await tx<{ id: string; starts_at: Date; lead_id: string | null; status: string }[]>`
      select id, starts_at, lead_id, status from app.appointments where tenant_id = ${actor.tenantId} and id = ${id} for update`;
    if (!cur) throw notFound("Appointment");
    const [row] = await tx<{ id: string; starts_at: Date }[]>`
      update app.appointments set
        title = coalesce(${patch.title ?? null}, title),
        starts_at = coalesce(${patch.startsAt ?? null}::timestamptz, starts_at),
        duration_minutes = coalesce(${patch.durationMinutes ?? null}, duration_minutes),
        status = coalesce(${patch.status ?? null}, status),
        notes = case when ${patch.notes !== undefined} then ${patch.notes ?? null} else notes end,
        reminder_sent_at = case when ${patch.startsAt ?? null}::timestamptz is not null then null else reminder_sent_at end
      where id = ${id} returning id, starts_at`;
    if (patch.startsAt && row.starts_at.getTime() !== cur.starts_at.getTime()) await scheduleReminder(tx, actor.tenantId, row);
    if (patch.status && patch.status !== cur.status && cur.lead_id) {
      await tx`insert into app.activities (tenant_id, lead_id, actor_user_id, type, body)
               values (${actor.tenantId}, ${cur.lead_id}, ${actor.user.userId}, 'appointment', ${`Appointment marked ${patch.status.replace("_", " ")}`})`;
    }
    const [full] = await tx<Row[]>`select ${SELECT(tx)} from app.appointments a left join app.profiles p on p.user_id = a.assigned_to where a.id = ${id}`;
    return map(full);
  });
}

export async function deleteAppointment(actor: Actor, id: string): Promise<void> {
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`delete from app.appointments where tenant_id = ${actor.tenantId} and id = ${id} returning id`;
    if (!rows.length) throw notFound("Appointment");
  });
}

function formatIST(d: Date): string {
  return new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(d);
}

/** Job: remind the customer ~24h before (email, plus WhatsApp template when available). */
export async function appointmentReminder(job: Job): Promise<void> {
  const tenantId = job.tenant_id!;
  const { appointmentId, startsAt } = job.payload as { appointmentId?: string; startsAt?: string };
  await withServiceTx(async (tx) => {
    const [a] = await tx<
      { id: string; title: string; customer_name: string; customer_email: string | null; customer_phone: string | null; starts_at: Date; status: string; lead_id: string | null; reminder_sent_at: Date | null; tenant_name: string; settings: Record<string, unknown>; limits: PlanLimits }[]
    >`
      select a.id, a.title, a.customer_name, a.customer_email, a.customer_phone, a.starts_at, a.status, a.lead_id,
             a.reminder_sent_at, t.name as tenant_name, t.settings, p.limits
      from app.appointments a join app.tenants t on t.id = a.tenant_id join app.plans p on p.id = t.plan_id
      where a.tenant_id = ${tenantId} and a.id = ${appointmentId ?? ""} for update of a`;
    // Skip if cancelled/done, already reminded, or rescheduled since this job was queued.
    if (!a || a.status !== "scheduled" || a.reminder_sent_at || a.starts_at.toISOString() !== startsAt) return;
    if (a.starts_at.getTime() < Date.now()) return;
    const when = formatIST(a.starts_at);
    const phone = (a.settings?.phone as string | undefined) ?? "";
    if (a.customer_email) {
      await queueEmail(tx, {
        tenantId,
        to: a.customer_email,
        subject: `Reminder: ${a.title} on ${when}`,
        body: `Hi ${a.customer_name},\n\nThis is a reminder of your appointment "${a.title}" with ${a.tenant_name} on ${when} (IST).\n\n${phone ? `To reschedule, call ${phone}.\n\n` : ""}See you soon!\n${a.tenant_name}`,
        leadId: a.lead_id,
        idempotencyKey: `apptrem-email:${a.id}:${startsAt}`,
      });
    }
    if (a.customer_phone && a.limits?.whatsapp_enabled) {
      await queueWhatsApp(tx, {
        tenantId,
        to: a.customer_phone,
        templateName: "appointment_reminder",
        languageCode: "en",
        params: [a.customer_name, a.title, when],
        leadId: a.lead_id,
        idempotencyKey: `apptrem-wa:${a.id}:${startsAt}`,
      });
    }
    await tx`update app.appointments set reminder_sent_at = now() where id = ${a.id}`;
  });
}
