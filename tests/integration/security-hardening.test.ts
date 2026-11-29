import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withServiceTx, withUserTx } from "@/server/db/client";
import { createLead } from "@/server/services/leads";
import { removeMember } from "@/server/services/tenants";
import { cleanupFixtures, closeAll } from "../helpers/fixtures";
import { cleanupTestPlans, makeBusiness, setPlanLimits } from "../helpers/actors";

type Biz = Awaited<ReturnType<typeof makeBusiness>>;

/** Database-level hardening from migration 0003 (security review findings L2/L3). */
describe("security hardening (DB level)", () => {
  let a: Biz;
  let b: Biz;
  let leadId: string;

  beforeAll(async () => {
    a = await makeBusiness("hard-a");
    b = await makeBusiness("hard-b");
    leadId = (await createLead(a.memberActor, { name: "L", email: "l@test.local", phone: null, company: null, message: null, source: "manual", status: "new", tags: [], consentMarketing: false })).id;
  });
  afterAll(async () => {
    await cleanupFixtures();
    await cleanupTestPlans();
    await closeAll();
  });

  it("members cannot soft-delete leads even with raw SQL; owners can", async () => {
    await expect(withUserTx(a.member, (tx) => tx`update app.leads set deleted_at = now() where id = ${leadId}`)).rejects.toMatchObject({ code: "42501" });
    // Members can still edit other fields.
    await withUserTx(a.member, (tx) => tx`update app.leads set name = 'Edited' where id = ${leadId}`);
    await withUserTx(a.owner, (tx) => tx`update app.leads set deleted_at = now() where id = ${leadId}`);
  });

  it("enqueue_job rejects tenant-less jobs and non-allow-listed types from users", async () => {
    await expect(withUserTx(a.member, (tx) => tx`select app.enqueue_job(null, 'maintenance.cleanup', '{}'::jsonb)`)).rejects.toMatchObject({ code: "42501" });
    await expect(withUserTx(a.member, (tx) => tx`select app.enqueue_job(${a.tenantId}, 'notification.send', '{}'::jsonb)`)).rejects.toMatchObject({ code: "42501" });
    await expect(withUserTx(a.member, (tx) => tx`select app.enqueue_job(${b.tenantId}, 'workflow.trigger', '{}'::jsonb)`)).rejects.toMatchObject({ code: "42501" });
    const [ok] = await withUserTx(a.member, (tx) => tx<{ id: string }[]>`select app.enqueue_job(${a.tenantId}, 'workflow.trigger', '{}'::jsonb)::text as id`);
    expect(ok.id).toBeTruthy();
  });

  it("consume_quota ignores a caller-supplied unlimited limit and uses the plan", async () => {
    await setPlanLimits(a.tenantId, { ai_messages_per_month: 1 });
    const call = () => withUserTx(a.member, (tx) => tx<{ v: string }[]>`select app.consume_quota(${a.tenantId}, 'ai_messages', 1, null)::text as v`);
    expect(Number((await call())[0].v)).toBe(1);
    expect(Number((await call())[0].v)).toBe(-1); // over the plan limit despite p_limit = null
  });

  it("authenticated users no longer have sequence privileges", async () => {
    const [r] = await withServiceTx((tx) => tx<{ n: number }[]>`
      select count(*)::int as n from information_schema.role_usage_grants
      where grantee = 'authenticated' and object_schema = 'app' and object_type = 'SEQUENCE'`);
    expect(r.n).toBe(0);
  });

  it("leaving a business is audited atomically", async () => {
    await removeMember(b.memberActor, b.member.userId);
    const rows = await withServiceTx((tx) => tx`
      select 1 from app.audit_logs where tenant_id = ${b.tenantId} and action = 'member.leave' and actor_user_id = ${b.member.userId}`);
    expect(rows).toHaveLength(1);
    const still = await withServiceTx((tx) => tx`select 1 from app.tenant_members where tenant_id = ${b.tenantId} and user_id = ${b.member.userId}`);
    expect(still).toHaveLength(0);
  });
});
