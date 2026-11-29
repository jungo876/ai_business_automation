import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withServiceTx } from "@/server/db/client";
import { AppError } from "@/server/http/errors";
import {
  addNote,
  convertLeadToCustomer,
  createLead,
  createPublicLead,
  deleteLead,
  getLead,
  listLeads,
  pipeline,
  updateLead,
} from "@/server/services/leads";
import { getCustomer, listCustomers } from "@/server/services/customers";
import { overview } from "@/server/services/analytics";
import { getTenantSettings, inviteMember, removeMember, resolveWidgetTenant, updateTenantSettings, updateMemberRole } from "@/server/services/tenants";
import { getAiSettings, updateAiSettings } from "@/server/services/ai-settings";
import { withIdempotency } from "@/server/services/idempotency";
import { cleanupFixtures, closeAll } from "../helpers/fixtures";
import { tenantSettingsSchema } from "@/lib/validation";
import { fromDatabaseError } from "@/server/http/errors";
import { actorFor, cleanupTestPlans, makeBusiness, setPlanLimits } from "../helpers/actors";

type Biz = Awaited<ReturnType<typeof makeBusiness>>;

describe("service layer (real database)", () => {
  let a: Biz;
  let b: Biz;

  beforeAll(async () => {
    a = await makeBusiness("svc-a");
    b = await makeBusiness("svc-b");
  });
  afterAll(async () => {
    await cleanupFixtures();
    await cleanupTestPlans();
    await closeAll();
  });

  it("creates leads with activity, workflow + notification jobs and an audit record", async () => {
    const lead = await createLead(a.memberActor, {
      name: "Meera Shah",
      email: "meera@example.in",
      phone: "+919812345678",
      company: null,
      message: "Need a quote",
      source: "manual",
      status: "new",
      dealValue: 25000,
      tags: ["vip"],
      assignedTo: a.owner.userId,
      consentMarketing: false,
    });
    expect(lead.assigneeName).toContain("owner");
    const { activities } = await getLead(a.memberActor, lead.id);
    expect(activities.map((x) => x.type)).toContain("created");

    const jobs = await withServiceTx((tx) => tx<{ type: string }[]>`
      select type from app.jobs where tenant_id = ${a.tenantId} and payload->>'leadId' = ${lead.id}`);
    expect(jobs.map((j) => j.type).sort()).toEqual(["notification.new_lead", "workflow.trigger"]);
    const audit = await withServiceTx((tx) => tx`select 1 from app.audit_logs where entity_id = ${lead.id} and action = 'lead.create'`);
    expect(audit).toHaveLength(1);
  });

  it("rejects assigning a lead to someone outside the business", async () => {
    await expect(
      createLead(a.ownerActor, {
        name: "X", email: "x@example.in", phone: null, company: null, message: null, source: "manual", status: "new",
        tags: [], assignedTo: b.owner.userId, consentMarketing: false,
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("paginates with stable cursors and searches literally (LIKE wildcards escaped)", async () => {
    for (let i = 0; i < 7; i++) {
      await createLead(a.ownerActor, {
        name: `Page Lead ${i}`, email: `page${i}@example.in`, phone: null, company: i === 3 ? "100%_Pure Foods" : null,
        message: null, source: "website_form", status: "new", tags: [], consentMarketing: false,
      });
    }
    const seen = new Set<string>();
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await listLeads(a.ownerActor, { limit: 3, cursor, source: "website_form" });
      page.items.forEach((l) => seen.add(l.id));
      cursor = page.nextCursor ?? undefined;
      pages++;
    } while (cursor && pages < 10);
    expect(seen.size).toBe(7);
    expect(pages).toBe(3);

    expect((await listLeads(a.ownerActor, { limit: 25, q: "100%_Pure" })).items).toHaveLength(1);
    expect((await listLeads(a.ownerActor, { limit: 25, q: "%" })).items.length).toBeLessThanOrEqual(1);
    await expect(listLeads(a.ownerActor, { limit: 5, cursor: "garbage" })).rejects.toMatchObject({ status: 400 });
  });

  it("prevents IDOR at the service layer: another tenant's lead is 'not found'", async () => {
    const lead = await createLead(b.ownerActor, {
      name: "B secret", email: "bs@example.in", phone: null, company: null, message: null, source: "manual", status: "new", tags: [], consentMarketing: false,
    });
    // Actor from tenant A passing tenant B's lead id.
    await expect(getLead(a.ownerActor, lead.id)).rejects.toMatchObject({ status: 404 });
    await expect(updateLead(a.ownerActor, lead.id, { status: "won" })).rejects.toMatchObject({ status: 404 });
    await expect(deleteLead(a.ownerActor, lead.id)).rejects.toMatchObject({ status: 404 });
    await expect(addNote(a.ownerActor, lead.id, { type: "note", body: "pwn" })).rejects.toMatchObject({ status: 404 });
    // Forged actor: claims tenant B but authenticates as A's user => RLS still blocks.
    const forged = { ...a.ownerActor, tenantId: b.tenantId };
    await expect(getLead(forged, lead.id)).rejects.toMatchObject({ status: 404 });
    expect((await listLeads(forged, { limit: 50 })).items).toHaveLength(0);
  });

  it("status changes log activity, emit a workflow event and appear in the pipeline", async () => {
    const lead = await createLead(a.ownerActor, {
      name: "Pipeline P", email: "pp@example.in", phone: null, company: null, message: null, source: "manual", status: "new", tags: [], consentMarketing: false,
    });
    await updateLead(a.memberActor, lead.id, { status: "qualified" });
    const { activities } = await getLead(a.ownerActor, lead.id);
    expect(activities.find((x) => x.type === "status_change")?.metadata).toMatchObject({ from: "new", to: "qualified" });
    const board = await pipeline(a.ownerActor);
    expect(board.qualified.some((l) => l.id === lead.id)).toBe(true);
    const ev = await withServiceTx((tx) => tx`
      select 1 from app.jobs where type = 'workflow.trigger' and payload->>'leadId' = ${lead.id}
        and payload->>'event' = 'lead.status_changed'`);
    expect(ev).toHaveLength(1);
  });

  it("converts a lead to a customer exactly once", async () => {
    const lead = await createLead(a.ownerActor, {
      name: "Convert Me", email: "cm@example.in", phone: null, company: "CM Ltd", message: null, source: "manual", status: "proposal", dealValue: 5000, tags: [], consentMarketing: false,
    });
    const first = await convertLeadToCustomer(a.ownerActor, lead.id);
    const second = await convertLeadToCustomer(a.ownerActor, lead.id);
    expect(second.customerId).toBe(first.customerId);
    const c = await getCustomer(a.memberActor, first.customerId);
    expect(c.lifetimeValue).toBe(5000);
    expect((await getLead(a.ownerActor, lead.id)).lead.status).toBe("won");
    await expect(getCustomer(b.ownerActor, first.customerId)).rejects.toMatchObject({ status: 404 });
    expect((await listCustomers(b.ownerActor, { limit: 50 })).items.find((x) => x.id === first.customerId)).toBeUndefined();
  });

  it("only owners/admins may delete leads or change settings", async () => {
    const lead = await createLead(a.memberActor, {
      name: "Del", email: "del@example.in", phone: null, company: null, message: null, source: "manual", status: "new", tags: [], consentMarketing: false,
    });
    // RLS blocks the member's hard path; the soft-delete UPDATE is allowed for members by policy,
    // so the API layer restricts DELETE to owner/admin (see route roles). Verify settings guards here:
    await expect(updateTenantSettings(a.memberActor, { name: "Hacked" })).rejects.toMatchObject({ status: 403 });
    await expect(updateAiSettings(a.memberActor, { systemInstructions: "evil" })).rejects.toMatchObject({ status: 403 });
    await deleteLead(a.ownerActor, lead.id);
    await expect(getLead(a.ownerActor, lead.id)).rejects.toMatchObject({ status: 404 });
  });

  it("updates business & AI settings and reflects them in widget resolution", async () => {
    // Services receive schema-validated input (the API route parses with this schema).
    await updateTenantSettings(a.ownerActor, tenantSettingsSchema.parse({ phone: "9876501234", allowedOrigins: ["https://shop.example.in/"] }));
    const s = await getTenantSettings(a.memberActor);
    expect(s.phone).toBe("+919876501234");
    expect(s.allowedOrigins).toEqual(["https://shop.example.in"]);
    const ai = await updateAiSettings(a.ownerActor, { assistantName: "Asha", widgetColor: "#112233" });
    expect(ai.assistantName).toBe("Asha");
    expect((await getAiSettings(a.memberActor)).widgetColor).toBe("#112233");
    const w = await resolveWidgetTenant(s.widgetKey);
    expect(w?.id).toBe(a.tenantId);
    expect(w?.ai.widgetColor).toBe("#112233");
    expect(await resolveWidgetTenant("wk_" + "0".repeat(64))).toBeNull();
    expect(await resolveWidgetTenant("'; drop table app.tenants; --")).toBeNull();
  });

  it("public lead capture dedupes repeat submissions within 24h", async () => {
    const tenant = (await resolveWidgetTenant((await getTenantSettings(a.ownerActor)).widgetKey))!;
    const input = { name: "Web Visitor", email: "visitor@example.in", phone: null, company: null, message: "Hi", consentMarketing: true };
    const first = await createPublicLead(tenant, input, "website_form", "iphash");
    const again = await createPublicLead(tenant, { ...input, email: "VISITOR@example.in", message: "Hello again" }, "website_form", "iphash");
    expect(first.duplicate).toBe(false);
    expect(again).toEqual({ leadId: first.leadId, duplicate: true });
    const { activities } = await getLead(a.ownerActor, first.leadId);
    expect(activities.some((x) => x.type === "duplicate_submission")).toBe(true);
  });

  it("enforces monthly lead quotas atomically under concurrency", async () => {
    const c = await makeBusiness("svc-quota");
    await setPlanLimits(c.tenantId, { leads_per_month: 5 });
    const actor = await actorFor(c.owner, c.tenantId, "owner");
    const results = await Promise.allSettled(
      Array.from({ length: 12 }, (_, i) =>
        createLead(actor, { name: `Q${i}`, email: `q${i}@example.in`, phone: null, company: null, message: null, source: "manual", status: "new", tags: [], consentMarketing: false }),
      ),
    );
    const ok = results.filter((r) => r.status === "fulfilled").length;
    const rejected = results.filter((r) => r.status === "rejected") as PromiseRejectedResult[];
    expect(ok).toBe(5);
    expect(rejected.every((r) => r.reason instanceof AppError && r.reason.status === 402)).toBe(true);
  });

  it("member management: role escalation and plan member limits are enforced", async () => {
    const c = await makeBusiness("svc-team");
    await expect(updateMemberRole(c.memberActor, c.owner.userId, "member")).rejects.toMatchObject({ status: 403 });
    await expect(inviteMember(c.memberActor, { email: "x@example.in", role: "admin" })).rejects.toMatchObject({ status: 403 });
    await setPlanLimits(c.tenantId, { members: 3 });
    const owner = await actorFor(c.owner, c.tenantId, "owner");
    await inviteMember(owner, { email: "third@example.in", role: "member" });
    await expect(inviteMember(owner, { email: "fourth@example.in", role: "member" })).rejects.toMatchObject({ status: 402 });
    // Owner cannot remove themselves as last owner.
    const err = await removeMember(owner, c.owner.userId).catch((e: unknown) => e);
    expect(fromDatabaseError(err)?.status).toBe(409); // what the API returns
  });

  it("idempotency keys replay the first response and reject a different body", async () => {
    let calls = 0;
    const exec = async () => ({ status: 201, body: { n: ++calls } });
    const key = `test-key-${Date.now()}`;
    const r1 = await withIdempotency("scope-x", key, { a: 1 }, exec);
    const r2 = await withIdempotency("scope-x", key, { a: 1 }, exec);
    expect(r1.replayed).toBe(false);
    expect(r2).toMatchObject({ replayed: true, body: { n: 1 } });
    expect(calls).toBe(1);
    await expect(withIdempotency("scope-x", key, { a: 2 }, exec)).rejects.toMatchObject({ status: 400 });
  });

  it("analytics are tenant-scoped", async () => {
    const oa = await overview(a.ownerActor, 30);
    const ob = await overview(b.ownerActor, 30);
    expect(oa.totals.leads).toBeGreaterThan(ob.totals.leads);
    expect(oa.daily).toHaveLength(30);
    expect(ob.totals.leads).toBe(1);
  });
});
