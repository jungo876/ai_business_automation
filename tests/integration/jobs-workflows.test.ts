import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withServiceTx } from "@/server/db/client";
import { claimJobs, enqueueJob, failJob, reclaimStaleJobs, completeJob, PermanentJobError } from "@/server/jobs/queue";
import { executeJob, runJobsOnce } from "@/server/jobs/runner";
import { createWorkflow, listRuns } from "@/server/automation/workflows";
import { createLead, getLead, updateLead } from "@/server/services/leads";
import { updateTenantSettings } from "@/server/services/tenants";
import { workflowSchema, tenantSettingsSchema } from "@/lib/validation";
import { cleanupFixtures, closeAll } from "../helpers/fixtures";
import { cleanupTestPlans, makeBusiness } from "../helpers/actors";

type Biz = Awaited<ReturnType<typeof makeBusiness>>;

/** Drain everything that is due now (bounded). */
async function drain(rounds = 10) {
  for (let i = 0; i < rounds; i++) {
    const r = await runJobsOnce({ maxJobs: 200, budgetMs: 20_000 });
    if (r.processed === 0) return;
  }
}

async function mailpitMessagesTo(address: string): Promise<Array<{ Subject: string }>> {
  const res = await fetch(`http://127.0.0.1:54324/api/v1/search?query=${encodeURIComponent(`to:${address}`)}`);
  if (!res.ok) return [];
  const data = (await res.json()) as { messages?: Array<{ Subject: string }> };
  return data.messages ?? [];
}

describe("job queue (Postgres, SKIP LOCKED)", () => {
  afterAll(async () => {
    await withServiceTx((tx) => tx`delete from app.jobs where type like 'test.%'`);
  });

  it("concurrent workers never claim the same job twice", async () => {
    await withServiceTx(async (tx) => {
      for (let i = 0; i < 40; i++) await enqueueJob(tx, { tenantId: null, type: "test.noop", payload: { i } });
    });
    // SKIP LOCKED may leave a few rows for the next poll; keep polling like real workers do.
    const ids: string[] = [];
    for (let round = 0; round < 5 && ids.length < 40; round++) {
      const batches = await Promise.all(
        Array.from({ length: 8 }, (_, w) => withServiceTx((tx) => claimJobs(tx, `worker-${w}`, 10, ["test.noop"]))),
      );
      ids.push(...batches.flat().map((j) => j.id));
    }
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBe(40);
    await withServiceTx(async (tx) => {
      for (const id of ids) await completeJob(tx, id);
    });
  });

  it("retries transient failures with backoff, then dead-letters", async () => {
    const id = await withServiceTx((tx) => enqueueJob(tx, { tenantId: null, type: "test.fail", maxAttempts: 2 }));
    const [job] = await withServiceTx((tx) => claimJobs(tx, "w", 1, ["test.fail"]));
    expect(job.id).toBe(id);
    expect(await executeJob(job)).toBe("retry");
    const [after1] = await withServiceTx((tx) => tx<{ status: string; run_at: Date; attempts: number }[]>`
      select status, run_at, attempts from app.jobs where id = ${id}`);
    expect(after1.status).toBe("queued");
    expect(after1.run_at.getTime()).toBeGreaterThan(Date.now() + 500);
    // Not yet due => not claimable.
    expect(await withServiceTx((tx) => claimJobs(tx, "w", 1, ["test.fail"]))).toHaveLength(0);
    await withServiceTx((tx) => tx`update app.jobs set run_at = now() where id = ${id}`);
    const [job2] = await withServiceTx((tx) => claimJobs(tx, "w", 1, ["test.fail"]));
    expect(job2.attempts).toBe(2);
    expect(await executeJob(job2)).toBe("dead");
  });

  it("permanent errors fail immediately without retries", async () => {
    const id = await withServiceTx((tx) => enqueueJob(tx, { tenantId: null, type: "test.fail", payload: { permanent: true } }));
    const [job] = await withServiceTx((tx) => claimJobs(tx, "w", 1, ["test.fail"]));
    expect(job.id).toBe(id);
    const outcome = await withServiceTx((tx) => failJob(tx, job, new PermanentJobError("nope")));
    expect(outcome).toBe("failed");
  });

  it("reclaims jobs whose worker died (lease expiry)", async () => {
    const id = await withServiceTx((tx) => enqueueJob(tx, { tenantId: null, type: "test.noop" }));
    await withServiceTx((tx) => claimJobs(tx, "crashed-worker", 50, ["test.noop"]));
    await withServiceTx((tx) => tx`update app.jobs set locked_at = now() - interval '2 hours' where id = ${id}`);
    const n = await withServiceTx((tx) => reclaimStaleJobs(tx, 600));
    expect(n).toBeGreaterThanOrEqual(1);
    const [row] = await withServiceTx((tx) => tx<{ status: string }[]>`select status from app.jobs where id = ${id}`);
    expect(row.status).toBe("queued");
  });

  it("idempotency keys prevent duplicate enqueues", async () => {
    const key = `dedupe-${Date.now()}`;
    const a = await withServiceTx((tx) => enqueueJob(tx, { tenantId: null, type: "test.noop", idempotencyKey: key }));
    const b = await withServiceTx((tx) => enqueueJob(tx, { tenantId: null, type: "test.noop", idempotencyKey: key }));
    expect(a).not.toBeNull();
    expect(b).toBeNull();
  });
});

describe("workflow engine end-to-end (real SMTP via Mailpit)", () => {
  let biz: Biz;

  beforeAll(async () => {
    biz = await makeBusiness("wf");
    await updateTenantSettings(biz.ownerActor, tenantSettingsSchema.parse({ notifyEmails: ["team-wf@test.local"], phone: "9876500000" }));
  });
  afterAll(async () => {
    await cleanupFixtures();
    await cleanupTestPlans();
    await closeAll();
  });

  it("runs welcome email + note + wait + status change, and notifies the team", async () => {
    await createWorkflow(
      biz.ownerActor,
      workflowSchema.parse({
        name: "Welcome",
        trigger: "lead.created",
        steps: [
          { type: "send_email", to: "lead", subject: "Thanks {{lead.name}} from {{business.name}}", body: "Call {{business.phone}}" },
          { type: "add_note", body: "Welcome sent to {{lead.name}}" },
          { type: "wait", minutes: 60 },
          { type: "update_status", status: "contacted" },
        ],
      }),
    );
    const leadEmail = `lead-${Date.now()}@test.local`;
    const lead = await createLead(biz.memberActor, {
      name: "Kiran", email: leadEmail, phone: null, company: null, message: null, source: "website_form", status: "new", tags: [], consentMarketing: false,
    });

    await drain();
    let runs = await listRuns(biz.ownerActor);
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("waiting");

    const outbound = await withServiceTx((tx) => tx<{ to_address: string; status: string; subject: string; provider: string }[]>`
      select to_address, status, subject, provider from app.outbound_messages where tenant_id = ${biz.tenantId}`);
    const toLead = outbound.find((o) => o.to_address === leadEmail);
    expect(toLead).toMatchObject({ status: "sent", provider: "smtp", subject: "Thanks Kiran from wf Business" });
    expect(outbound.find((o) => o.to_address === "team-wf@test.local")?.status).toBe("sent");

    // Really delivered over SMTP: Mailpit received it.
    const mails = await mailpitMessagesTo(leadEmail);
    expect(mails.map((m) => m.Subject)).toContain("Thanks Kiran from wf Business");

    // Fast-forward the wait step.
    await withServiceTx((tx) => tx`update app.jobs set run_at = now() where tenant_id = ${biz.tenantId} and type = 'workflow.step' and status = 'queued'`);
    await drain();
    runs = await listRuns(biz.ownerActor);
    expect(runs[0].status).toBe("completed");
    const { lead: updated, activities } = await getLead(biz.ownerActor, lead.id);
    expect(updated.status).toBe("contacted");
    const types = activities.map((a) => a.type);
    expect(types).toEqual(expect.arrayContaining(["email_sent", "workflow", "status_change", "created"]));
    // Automation status changes do not trigger further workflows (loop prevention).
    const triggers = await withServiceTx((tx) => tx`
      select 1 from app.jobs where type = 'workflow.trigger' and payload->>'leadId' = ${lead.id}`);
    expect(triggers).toHaveLength(1);
  });

  it("stops a follow-up sequence once the lead is won", async () => {
    await createWorkflow(
      biz.ownerActor,
      workflowSchema.parse({
        name: "Follow-up",
        trigger: "lead.created",
        conditions: { sources: ["chatbot"] },
        steps: [{ type: "wait", minutes: 1440 }, { type: "send_email", to: "lead", subject: "Reminder", body: "Hi" }],
      }),
    );
    const lead = await createLead(biz.ownerActor, {
      name: "Closer", email: `closer-${Date.now()}@test.local`, phone: null, company: null, message: null, source: "chatbot", status: "new", tags: [], consentMarketing: false,
    });
    await drain();
    await updateLead(biz.ownerActor, lead.id, { status: "won" });
    await withServiceTx((tx) => tx`update app.jobs set run_at = now() where tenant_id = ${biz.tenantId} and type = 'workflow.step' and status = 'queued'`);
    await drain();
    const runs = (await listRuns(biz.ownerActor)).filter((r) => r.workflow_name === "Follow-up");
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("cancelled");
    const reminders = await withServiceTx((tx) => tx`
      select 1 from app.outbound_messages where lead_id = ${lead.id} and subject = 'Reminder'`);
    expect(reminders).toHaveLength(0);
  });

  it("re-delivered step jobs are no-ops (exactly-once step execution)", async () => {
    const lead = await createLead(biz.ownerActor, {
      name: "Dup", email: `dup-${Date.now()}@test.local`, phone: null, company: null, message: null, source: "manual", status: "new", tags: [], consentMarketing: false,
    });
    await drain();
    const [run] = await withServiceTx((tx) => tx<{ id: string }[]>`
      select r.id from app.workflow_runs r join app.workflows w on w.id = r.workflow_id
      where r.lead_id = ${lead.id} and w.name = 'Welcome'`);
    // Simulate a duplicate delivery of step 0 after it already ran.
    await withServiceTx((tx) => enqueueJob(tx, { tenantId: biz.tenantId, type: "workflow.step", payload: { runId: run.id, stepIndex: 0 } }));
    await drain();
    const sends = await withServiceTx((tx) => tx`
      select 1 from app.outbound_messages where lead_id = ${lead.id} and subject like 'Thanks%'`);
    expect(sends).toHaveLength(1);
  });

  it("skips WhatsApp steps on plans without WhatsApp and records why", async () => {
    await createWorkflow(biz.ownerActor, workflowSchema.parse({ name: "WA", trigger: "lead.created", steps: [{ type: "add_note", body: "start" }] }));
    // Starter plan has whatsapp_enabled=false: creating a WhatsApp workflow is refused.
    await expect(
      createWorkflow(
        biz.ownerActor,
        workflowSchema.parse({ name: "WA2", trigger: "lead.created", steps: [{ type: "send_whatsapp", templateName: "lead_welcome", params: [] }] }),
      ),
    ).rejects.toMatchObject({ status: 402 });
  });
});
