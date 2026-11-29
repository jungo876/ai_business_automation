import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/server/auth/supabase";
import { sql, withServiceTx, withUserTx, type DbUser } from "@/server/db/client";

export const TEST_PASSWORD = "TestPassw0rd!";

export interface TestUser extends DbUser {
  userId: string;
  email: string;
}

const createdUsers: string[] = [];
const createdTenants: string[] = [];

export async function createUser(prefix = "user"): Promise<TestUser> {
  const email = `${prefix}-${randomUUID().slice(0, 8)}@test.local`;
  const { data, error } = await supabaseAdmin().auth.admin.createUser({
    email,
    password: TEST_PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: `${prefix} tester` },
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  createdUsers.push(data.user.id);
  return { userId: data.user.id, email };
}

export async function createTenant(owner: TestUser, name = "Test Business"): Promise<string> {
  const slug = `t-${randomUUID().slice(0, 12)}`;
  const [row] = await withUserTx(owner, (tx) => tx<{ id: string }[]>`
    select app.create_tenant(${name}, ${slug}, '{}'::jsonb) as id`);
  createdTenants.push(row.id);
  return row.id;
}

export async function addMember(tenantId: string, user: TestUser, role: "owner" | "admin" | "member") {
  await withServiceTx((tx) => tx`
    insert into app.tenant_members (tenant_id, user_id, role) values (${tenantId}, ${user.userId}, ${role})`);
}

export async function makePlatformAdmin(user: TestUser) {
  await withServiceTx((tx) => tx`insert into app.platform_admins (user_id) values (${user.userId}) on conflict do nothing`);
}

export async function cleanupFixtures(): Promise<void> {
  if (createdTenants.length) {
    const ids = createdTenants.splice(0);
    await withServiceTx((tx) => tx`delete from app.tenants where id = any(${ids}::uuid[])`);
  }
  for (const id of createdUsers.splice(0)) {
    await supabaseAdmin().auth.admin.deleteUser(id).catch(() => {});
  }
}

export async function closeAll(): Promise<void> {
  await cleanupFixtures();
  await sql().end({ timeout: 5 });
}
