import { withServiceTx, jsonb } from "@/server/db/client";
import type { Actor } from "@/server/services/context";
import type { PlanLimits, TenantRole } from "@/lib/types";
import { addMember, createTenant, createUser, type TestUser } from "./fixtures";

export async function planLimits(tenantId: string): Promise<PlanLimits> {
  const [row] = await withServiceTx((tx) => tx<{ limits: PlanLimits }[]>`
    select p.limits from app.tenants t join app.plans p on p.id = t.plan_id where t.id = ${tenantId}`);
  return row.limits;
}

export async function actorFor(user: TestUser, tenantId: string, role: TenantRole): Promise<Actor> {
  return { user: { userId: user.userId, email: user.email }, tenantId, role, limits: await planLimits(tenantId), ipHash: "test" };
}

/** A tenant with an owner and a plain member. */
export async function makeBusiness(name: string) {
  const owner = await createUser(`${name}-owner`);
  const member = await createUser(`${name}-member`);
  const tenantId = await createTenant(owner, `${name} Business`);
  await addMember(tenantId, member, "member");
  return {
    tenantId,
    owner,
    member,
    ownerActor: await actorFor(owner, tenantId, "owner"),
    memberActor: await actorFor(member, tenantId, "member"),
  };
}

export async function setPlanLimits(tenantId: string, patch: Partial<PlanLimits>) {
  // Tests use a private plan so they never mutate the shared reference plans.
  const id = `t${tenantId.replace(/-/g, "").slice(0, 20)}`;
  await withServiceTx(async (tx) => {
    await tx`insert into app.plans (id, name, limits, is_public)
             select ${id}, 'Test plan', p.limits || ${jsonb(patch)}, false
             from app.plans p join app.tenants t on t.plan_id = p.id where t.id = ${tenantId}
             on conflict (id) do update set limits = app.plans.limits || ${jsonb(patch)}`;
    await tx`update app.tenants set plan_id = ${id} where id = ${tenantId}`;
  });
  return id;
}

export async function cleanupTestPlans() {
  await withServiceTx((tx) => tx`delete from app.plans where id like 't%' and is_public = false and name = 'Test plan'
                                  and not exists (select 1 from app.tenants where plan_id = app.plans.id)`);
}
