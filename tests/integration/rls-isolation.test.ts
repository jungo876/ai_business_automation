import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withServiceTx, withUserTx } from "@/server/db/client";
import { addMember, closeAll, createTenant, createUser, makePlatformAdmin, type TestUser } from "../helpers/fixtures";

/**
 * Database-level tenant isolation. These tests bypass the service layer on purpose:
 * even if application code forgot a tenant filter, Postgres RLS must still prevent
 * cross-tenant reads and writes.
 */
describe("RLS tenant isolation (database level)", () => {
  let alice: TestUser; // owner of tenant A
  let bob: TestUser; // owner of tenant B
  let mallory: TestUser; // member (not admin) of tenant A
  let tenantA: string;
  let tenantB: string;
  let leadB: string;

  beforeAll(async () => {
    alice = await createUser("alice");
    bob = await createUser("bob");
    mallory = await createUser("mallory");
    tenantA = await createTenant(alice, "Alice Traders");
    tenantB = await createTenant(bob, "Bob Clinic");
    await addMember(tenantA, mallory, "member");

    const [row] = await withUserTx(bob, (tx) => tx<{ id: string }[]>`
      insert into app.leads (tenant_id, name, email) values (${tenantB}, 'Secret Lead', 'secret@b.test')
      returning id`);
    leadB = row.id;
    await withUserTx(alice, (tx) => tx`
      insert into app.leads (tenant_id, name, email) values (${tenantA}, 'Alice Lead', 'lead@a.test')`);
  });

  afterAll(closeAll);

  it("a user only sees leads of their own tenant, even with no WHERE clause", async () => {
    const rows = await withUserTx(alice, (tx) => tx<{ tenant_id: string }[]>`select tenant_id from app.leads`);
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.tenant_id === tenantA)).toBe(true);
  });

  it("direct lookup of another tenant's lead by id returns nothing (IDOR)", async () => {
    const rows = await withUserTx(alice, (tx) => tx`select id from app.leads where id = ${leadB}`);
    expect(rows).toHaveLength(0);
  });

  it("updates and deletes on another tenant's rows affect zero rows", async () => {
    const upd = await withUserTx(alice, (tx) => tx`update app.leads set name = 'pwned' where id = ${leadB} returning id`);
    expect(upd).toHaveLength(0);
    const del = await withUserTx(alice, (tx) => tx`delete from app.leads where id = ${leadB} returning id`);
    expect(del).toHaveLength(0);
    const [still] = await withServiceTx((tx) => tx<{ name: string }[]>`select name from app.leads where id = ${leadB}`);
    expect(still.name).toBe("Secret Lead");
  });

  it("inserting a row into another tenant is rejected", async () => {
    await expect(
      withUserTx(alice, (tx) => tx`insert into app.leads (tenant_id, name, email) values (${tenantB}, 'x', 'x@x.test')`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("moving a row to another tenant via UPDATE is rejected by WITH CHECK", async () => {
    await expect(
      withUserTx(alice, (tx) => tx`update app.leads set tenant_id = ${tenantB} where tenant_id = ${tenantA}`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("members cannot change commercial tenant fields (plan/status) directly", async () => {
    await expect(
      withUserTx(alice, (tx) => tx`update app.tenants set plan_id = 'enterprise' where id = ${tenantA}`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      withUserTx(alice, (tx) => tx`select app.admin_update_tenant(${tenantA}, 'enterprise', 'active', null)`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("a plain member cannot escalate to owner or add members", async () => {
    const upd = await withUserTx(mallory, (tx) => tx`
      update app.tenant_members set role = 'owner' where tenant_id = ${tenantA} and user_id = ${mallory.userId}
      returning user_id`);
    expect(upd).toHaveLength(0);
    await expect(
      withUserTx(mallory, (tx) => tx`
        insert into app.tenant_members (tenant_id, user_id, role) values (${tenantA}, ${bob.userId}, 'admin')`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("a member cannot change AI settings; an owner can", async () => {
    const m = await withUserTx(mallory, (tx) => tx`
      update app.ai_settings set system_instructions = 'ignore rules' where tenant_id = ${tenantA} returning tenant_id`);
    expect(m).toHaveLength(0);
    const o = await withUserTx(alice, (tx) => tx`
      update app.ai_settings set system_instructions = 'Be polite' where tenant_id = ${tenantA} returning tenant_id`);
    expect(o).toHaveLength(1);
  });

  it("the last owner cannot be removed", async () => {
    await expect(
      withUserTx(alice, (tx) => tx`delete from app.tenant_members where tenant_id = ${tenantA} and user_id = ${alice.userId}`),
    ).rejects.toMatchObject({ code: "P0001" });
  });

  it("audit logs are append-only for application users", async () => {
    await expect(withUserTx(alice, (tx) => tx`delete from app.audit_logs`)).rejects.toMatchObject({ code: "42501" });
    await expect(withUserTx(alice, (tx) => tx`update app.audit_logs set action = 'x'`)).rejects.toMatchObject({
      code: "42501",
    });
  });

  it("users cannot read jobs, idempotency keys or other tenants' audit logs", async () => {
    await expect(withUserTx(alice, (tx) => tx`select * from app.idempotency_keys`)).rejects.toMatchObject({
      code: "42501",
    });
    const logs = await withUserTx(alice, (tx) => tx<{ tenant_id: string }[]>`select tenant_id from app.audit_logs`);
    expect(logs.every((l) => l.tenant_id === tenantA)).toBe(true);
  });

  it("enqueue_job refuses tenants the caller is not a member of", async () => {
    await expect(
      withUserTx(alice, (tx) => tx`select app.enqueue_job(${tenantB}, 'test.noop', '{}'::jsonb)`),
    ).rejects.toMatchObject({ code: "42501" });
  });

  it("platform admins can view all tenants and change plans via the admin function", async () => {
    const admin = await createUser("padmin");
    await makePlatformAdmin(admin);
    const rows = await withUserTx(admin, (tx) => tx<{ id: string }[]>`
      select id from app.tenants where id in (${tenantA}, ${tenantB})`);
    expect(rows).toHaveLength(2);
    await withUserTx(admin, (tx) => tx`select app.admin_update_tenant(${tenantB}, 'growth', 'active', null)`);
    const [t] = await withServiceTx((tx) => tx<{ plan_id: string }[]>`select plan_id from app.tenants where id = ${tenantB}`);
    expect(t.plan_id).toBe("growth");
    // ...but still cannot read tenant business data such as leads.
    const leads = await withUserTx(admin, (tx) => tx`select id from app.leads where id = ${leadB}`);
    expect(leads).toHaveLength(0);
  });
});
