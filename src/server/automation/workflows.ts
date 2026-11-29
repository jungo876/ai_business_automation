import type { z } from "zod";
import { withServiceTx, withUserTx, type Db } from "../db/client";
import { notFound, quotaExceeded } from "../http/errors";
import { PermanentJobError, enqueueJob, type Job } from "../jobs/queue";
import { logger } from "../observability/logger";
import { dashboardLink, queueEmail, queueWhatsApp } from "../notifications/outbound";
import { render, type TemplateVars } from "../notifications/templates";
import { audit } from "../services/audit";
import { assertCanManage, type Actor } from "../services/context";
import type { PlanLimits } from "@/lib/types";
import { workflowSchema, workflowStepSchema, type WorkflowInput, type WorkflowStep } from "@/lib/validation";

/**
 * Follow-up automation engine.
 *
 * A trigger event (lead.created / lead.status_changed) creates one `workflow_run` per
 * matching workflow (unique per workflow + event, so duplicate events are no-ops).
 * Each step is executed by a `workflow.step` job carrying (runId, stepIndex). Executing
 * a step and advancing `current_step` happen in ONE transaction, so a re-delivered job
 * for an already-completed step is detected (stepIndex != current_step) and skipped.
 * `wait` steps re-enqueue themselves with a future run_at.
 *
 * Safety rules:
 *  - Status changes made BY a workflow do not emit new events (prevents infinite loops).
 *  - Runs started by lead.created stop automatically once the lead is won or lost.
 */

export interface WorkflowRecord {
  id: string;
  name: string;
  description: string;
  trigger: "lead.created" | "lead.status_changed";
  conditions: WorkflowInput["conditions"];
  steps: WorkflowStep[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  runs?: { total: number; running: number; completed: number; failed: number };
}

interface WfRow {
  id: string;
  name: string;
  description: string;
  trigger: WorkflowRecord["trigger"];
  conditions: WorkflowRecord["conditions"];
  steps: WorkflowStep[];
  is_active: boolean;
  created_at: Date;
  updated_at: Date;
  total?: number;
  running?: number;
  completed?: number;
  failed?: number;
}

const mapWf = (r: WfRow): WorkflowRecord => ({
  id: r.id,
  name: r.name,
  description: r.description,
  trigger: r.trigger,
  conditions: r.conditions ?? {},
  steps: r.steps ?? [],
  isActive: r.is_active,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
  runs:
    r.total !== undefined
      ? { total: r.total ?? 0, running: r.running ?? 0, completed: r.completed ?? 0, failed: r.failed ?? 0 }
      : undefined,
});

// ---------------------------------------------------------------------------
// CRUD (authenticated, RLS)
// ---------------------------------------------------------------------------
export async function listWorkflows(actor: Actor): Promise<WorkflowRecord[]> {
  const rows = await withUserTx(actor.user, (tx) => tx<WfRow[]>`
    select w.id, w.name, w.description, w.trigger, w.conditions, w.steps, w.is_active, w.created_at, w.updated_at,
           coalesce(r.total, 0)::int as total, coalesce(r.running, 0)::int as running,
           coalesce(r.completed, 0)::int as completed, coalesce(r.failed, 0)::int as failed
    from app.workflows w
    left join lateral (
      select count(*) as total,
             count(*) filter (where status in ('running', 'waiting')) as running,
             count(*) filter (where status = 'completed') as completed,
             count(*) filter (where status = 'failed') as failed
      from app.workflow_runs wr where wr.workflow_id = w.id
    ) r on true
    where w.tenant_id = ${actor.tenantId} and w.deleted_at is null
    order by w.created_at desc`);
  return rows.map(mapWf);
}

async function assertWorkflowQuota(tx: Db, actor: Actor, input: WorkflowInput) {
  if (input.steps.some((s) => s.type === "send_whatsapp") && !actor.limits.whatsapp_enabled) {
    throw quotaExceeded("WhatsApp steps require the Growth plan or higher");
  }
}

export async function createWorkflow(actor: Actor, input: WorkflowInput): Promise<WorkflowRecord> {
  assertCanManage(actor);
  return withUserTx(actor.user, async (tx) => {
    await assertWorkflowQuota(tx, actor, input);
    if (actor.limits.workflows != null) {
      const [{ n }] = await tx<{ n: number }[]>`
        select count(*)::int as n from app.workflows where tenant_id = ${actor.tenantId} and deleted_at is null`;
      if (n >= actor.limits.workflows) throw quotaExceeded("Your plan's workflow limit has been reached");
    }
    const [row] = await tx<WfRow[]>`
      insert into app.workflows (tenant_id, name, description, trigger, conditions, steps, is_active, created_by)
      values (${actor.tenantId}, ${input.name}, ${input.description}, ${input.trigger},
              ${JSON.stringify(input.conditions)}::jsonb, ${JSON.stringify(input.steps)}::jsonb, ${input.isActive},
              ${actor.user.userId})
      returning id, name, description, trigger, conditions, steps, is_active, created_at, updated_at`;
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "workflow.create", entityType: "workflow", entityId: row.id, ipHash: actor.ipHash });
    return mapWf(row);
  });
}

export async function updateWorkflow(actor: Actor, id: string, input: WorkflowInput): Promise<WorkflowRecord> {
  assertCanManage(actor);
  return withUserTx(actor.user, async (tx) => {
    await assertWorkflowQuota(tx, actor, input);
    const rows = await tx<WfRow[]>`
      update app.workflows set name = ${input.name}, description = ${input.description}, trigger = ${input.trigger},
        conditions = ${JSON.stringify(input.conditions)}::jsonb, steps = ${JSON.stringify(input.steps)}::jsonb,
        is_active = ${input.isActive}
      where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null
      returning id, name, description, trigger, conditions, steps, is_active, created_at, updated_at`;
    if (!rows[0]) throw notFound("Workflow");
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "workflow.update", entityType: "workflow", entityId: id, ipHash: actor.ipHash });
    return mapWf(rows[0]);
  });
}

export async function deleteWorkflow(actor: Actor, id: string): Promise<void> {
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`update app.workflows set deleted_at = now(), is_active = false
      where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null returning id`;
    if (!rows.length) throw notFound("Workflow");
    await tx`update app.workflow_runs set status = 'cancelled', error = 'Workflow deleted'
      where tenant_id = ${actor.tenantId} and workflow_id = ${id} and status in ('running', 'waiting')`;
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "workflow.delete", entityType: "workflow", entityId: id, ipHash: actor.ipHash });
  });
}

export async function listRuns(actor: Actor, limit = 50) {
  return withUserTx(actor.user, (tx) => tx<
    { id: string; workflow_name: string; lead_id: string | null; lead_name: string | null; status: string; current_step: number; step_count: number; error: string | null; created_at: Date; updated_at: Date }[]
  >`
    select r.id, w.name as workflow_name, r.lead_id, l.name as lead_name, r.status, r.current_step,
           jsonb_array_length(r.steps) as step_count, r.error, r.created_at, r.updated_at
    from app.workflow_runs r
    join app.workflows w on w.id = r.workflow_id
    left join app.leads l on l.id = r.lead_id
    where r.tenant_id = ${actor.tenantId}
    order by r.created_at desc limit ${limit}`);
}

export async function listOutbound(actor: Actor, limit = 50) {
  return withUserTx(actor.user, (tx) => tx<
    { id: string; channel: string; to_address: string; subject: string | null; status: string; provider: string | null; error: string | null; attempts: number; created_at: Date; sent_at: Date | null }[]
  >`
    select id, channel, to_address, subject, status, provider, error, attempts, created_at, sent_at
    from app.outbound_messages where tenant_id = ${actor.tenantId}
    order by created_at desc limit ${limit}`);
}

// ---------------------------------------------------------------------------
// Engine (service context, job handlers)
// ---------------------------------------------------------------------------
interface LeadForWf {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  status: string;
  source: string;
  deleted_at: Date | null;
}

export function matchesConditions(
  wf: { trigger: string; conditions: WorkflowInput["conditions"] },
  lead: { source: string; status: string },
  event: { event: string; toStatus?: string },
): boolean {
  if (wf.trigger !== event.event) return false;
  const c = wf.conditions ?? {};
  if (c.sources?.length && !c.sources.includes(lead.source as never)) return false;
  if (event.event === "lead.created" && c.statuses?.length && !c.statuses.includes(lead.status as never)) return false;
  if (event.event === "lead.status_changed" && c.toStatus && c.toStatus !== event.toStatus) return false;
  return true;
}

export async function handleTrigger(job: Job): Promise<void> {
  const tenantId = job.tenant_id;
  const p = job.payload as { event?: string; leadId?: string; eventId?: string; toStatus?: string };
  if (!tenantId || !p.event || !p.leadId || !p.eventId) throw new PermanentJobError("Invalid trigger payload");

  await withServiceTx(async (tx) => {
    const [lead] = await tx<LeadForWf[]>`
      select id, name, email, phone, company, status, source, deleted_at from app.leads
      where tenant_id = ${tenantId} and id = ${p.leadId!}`;
    if (!lead || lead.deleted_at) return;
    const workflows = await tx<{ id: string; trigger: string; conditions: WorkflowInput["conditions"]; steps: unknown }[]>`
      select id, trigger, conditions, steps from app.workflows
      where tenant_id = ${tenantId} and trigger = ${p.event!} and is_active and deleted_at is null`;
    for (const wf of workflows) {
      if (!matchesConditions(wf, lead, { event: p.event!, toStatus: p.toStatus })) continue;
      // Re-validate stored steps; a corrupted definition must not crash the engine.
      const steps = workflowSchema.shape.steps.safeParse(wf.steps);
      if (!steps.success) {
        logger.warn({ workflowId: wf.id }, "workflow_has_invalid_steps_skipped");
        continue;
      }
      const inserted = await tx<{ id: string }[]>`
        insert into app.workflow_runs (tenant_id, workflow_id, lead_id, status, current_step, steps, trigger_event_id)
        values (${tenantId}, ${wf.id}, ${lead.id}, 'running', 0, ${JSON.stringify(steps.data)}::jsonb, ${p.eventId!})
        on conflict (workflow_id, trigger_event_id) do nothing
        returning id`;
      if (inserted[0]) {
        await enqueueJob(tx, {
          tenantId,
          type: "workflow.step",
          payload: { runId: inserted[0].id, stepIndex: 0 },
          idempotencyKey: `wfstep:${inserted[0].id}:0`,
        });
      }
    }
  });
}

interface RunRow {
  id: string;
  workflow_id: string;
  lead_id: string | null;
  status: string;
  current_step: number;
  steps: unknown;
  trigger_event_id: string;
}

export async function handleStep(job: Job): Promise<void> {
  const tenantId = job.tenant_id;
  const p = job.payload as { runId?: string; stepIndex?: number; waited?: boolean };
  if (!tenantId || !p.runId || typeof p.stepIndex !== "number") throw new PermanentJobError("Invalid step payload");

  await withServiceTx(async (tx) => {
    const [run] = await tx<RunRow[]>`
      select id, workflow_id, lead_id, status, current_step, steps, trigger_event_id
      from app.workflow_runs where tenant_id = ${tenantId} and id = ${p.runId!} for update`;
    if (!run || (run.status !== "running" && run.status !== "waiting")) return;
    if (run.current_step !== p.stepIndex) return; // stale or duplicate delivery

    const parsedSteps = workflowSchema.shape.steps.safeParse(run.steps);
    if (!parsedSteps.success) {
      await tx`update app.workflow_runs set status = 'failed', error = 'Invalid step definition' where id = ${run.id}`;
      return;
    }
    const steps = parsedSteps.data;
    const step = steps[p.stepIndex];
    if (!step) {
      await tx`update app.workflow_runs set status = 'completed', completed_at = now() where id = ${run.id}`;
      return;
    }

    const [lead] = run.lead_id
      ? await tx<LeadForWf[]>`select id, name, email, phone, company, status, source, deleted_at
                               from app.leads where tenant_id = ${tenantId} and id = ${run.lead_id}`
      : [];
    if (!lead || lead.deleted_at) {
      await tx`update app.workflow_runs set status = 'cancelled', error = 'Lead no longer exists' where id = ${run.id}`;
      return;
    }
    if (run.trigger_event_id.startsWith("lead.created") && (lead.status === "won" || lead.status === "lost") && step.type !== "update_status" && step.type !== "add_note") {
      await tx`update app.workflow_runs set status = 'cancelled', error = ${`Stopped: lead marked ${lead.status}`} where id = ${run.id}`;
      return;
    }

    const [tenant] = await tx<{ name: string; settings: Record<string, unknown>; limits: PlanLimits }[]>`
      select t.name, t.settings, p.limits from app.tenants t join app.plans p on p.id = t.plan_id where t.id = ${tenantId}`;
    const vars: TemplateVars = {
      lead: { name: lead.name, email: lead.email, phone: lead.phone, company: lead.company, status: lead.status },
      business: {
        name: tenant.name,
        phone: (tenant.settings?.phone as string) ?? null,
        email: (tenant.settings?.email as string) ?? null,
        website: (tenant.settings?.website as string) ?? null,
      },
      link: dashboardLink(`/dashboard/leads/${lead.id}`),
    };
    const key = `${run.id}:${p.stepIndex}`;

    const advance = async () => {
      const next = p.stepIndex! + 1;
      if (next >= steps.length) {
        await tx`update app.workflow_runs set status = 'completed', current_step = ${next}, completed_at = now() where id = ${run.id}`;
      } else {
        await tx`update app.workflow_runs set status = 'running', current_step = ${next} where id = ${run.id}`;
        await enqueueJob(tx, {
          tenantId,
          type: "workflow.step",
          payload: { runId: run.id, stepIndex: next },
          idempotencyKey: `wfstep:${run.id}:${next}`,
        });
      }
    };

    const note = async (body: string) => {
      await tx`insert into app.activities (tenant_id, lead_id, type, body, metadata)
               values (${tenantId}, ${lead.id}, 'workflow', ${body.slice(0, 5000)},
                       ${JSON.stringify({ runId: run.id, step: p.stepIndex })}::jsonb)`;
    };

    switch (step.type) {
      case "wait": {
        if (!p.waited) {
          await tx`update app.workflow_runs set status = 'waiting' where id = ${run.id}`;
          await enqueueJob(tx, {
            tenantId,
            type: "workflow.step",
            payload: { runId: run.id, stepIndex: p.stepIndex, waited: true },
            runAt: new Date(Date.now() + step.minutes * 60_000),
            idempotencyKey: `wfwait:${key}`,
          });
          return;
        }
        await advance();
        return;
      }
      case "send_email": {
        const recipients =
          step.to === "lead"
            ? lead.email && (await consentOk(tx, tenantId, lead.id)) ? [lead.email] : []
            : ((tenant.settings?.notifyEmails as string[]) ?? []).slice(0, 10);
        if (recipients.length === 0) {
          await note(`Email step skipped: no ${step.to === "lead" ? "lead email address" : "team notification email"} configured`);
        }
        for (const to of recipients) {
          await queueEmail(tx, {
            tenantId,
            to,
            subject: render(step.subject, vars),
            body: render(step.body, vars),
            leadId: lead.id,
            workflowRunId: run.id,
            idempotencyKey: `wf:${key}:${to}`,
          });
        }
        await advance();
        return;
      }
      case "send_whatsapp": {
        if (!tenant.limits?.whatsapp_enabled) {
          await note("WhatsApp step skipped: not included in the current plan");
        } else if (!lead.phone) {
          await note("WhatsApp step skipped: lead has no phone number");
        } else {
          await queueWhatsApp(tx, {
            tenantId,
            to: lead.phone,
            templateName: step.templateName,
            languageCode: step.languageCode,
            params: step.params.map((x) => render(x, vars)),
            leadId: lead.id,
            workflowRunId: run.id,
            idempotencyKey: `wf:${key}:wa`,
          });
        }
        await advance();
        return;
      }
      case "update_status": {
        if (lead.status !== step.status) {
          // Intentionally does NOT emit lead.status_changed (loop prevention).
          await tx`update app.leads set status = ${step.status} where tenant_id = ${tenantId} and id = ${lead.id}`;
          await tx`insert into app.activities (tenant_id, lead_id, type, body, metadata)
                   values (${tenantId}, ${lead.id}, 'status_change', ${`Status changed from ${lead.status} to ${step.status} by automation`},
                           ${JSON.stringify({ from: lead.status, to: step.status, runId: run.id })}::jsonb)`;
        }
        await advance();
        return;
      }
      case "add_note": {
        await note(render(step.body, vars));
        await advance();
        return;
      }
    }
  });
}

async function consentOk(_tx: Db, _tenantId: string, _leadId: string): Promise<boolean> {
  // Transactional follow-ups to a lead who contacted the business are permitted.
  // Marketing-only campaigns would check leads.consent_marketing here.
  void _tx;
  void _tenantId;
  void _leadId;
  return true;
}

export function validateStep(step: unknown) {
  return workflowStepSchema.safeParse(step);
}

export type WorkflowCreateInput = z.infer<typeof workflowSchema>;
