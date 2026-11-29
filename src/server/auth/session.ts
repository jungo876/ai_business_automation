import "server-only";
import { cookies } from "next/headers";
import { cache } from "react";
import { supabaseServer } from "./supabase";
import { withUserTx, type DbUser } from "../db/client";
import { forbidden, unauthorized } from "../http/errors";
import { enrichContext } from "../observability/context";
import type { PlanLimits, TenantRole } from "@/lib/types";

export const ACTIVE_TENANT_COOKIE = "active_tenant";

export interface AuthUser extends DbUser {
  userId: string;
  email: string | null;
}

export interface TenantSummary {
  id: string;
  name: string;
  slug: string;
  planId: string;
  planName: string;
  status: string;
  trialEndsAt: string | null;
  widgetKey: string;
  role: TenantRole;
  limits: PlanLimits;
}

export interface TenantContext {
  user: AuthUser;
  tenant: TenantSummary;
  role: TenantRole;
  memberships: TenantSummary[];
}

/**
 * Verify the session with Supabase Auth. `getClaims()` validates the JWT signature
 * (locally with asymmetric keys, or via the Auth server for legacy symmetric keys);
 * we never trust an unverified cookie payload.
 */
export const getAuthUser = cache(async (): Promise<AuthUser | null> => {
  const supabase = await supabaseServer();
  const { data, error } = await supabase.auth.getClaims();
  if (error || !data?.claims?.sub) return null;
  const claims = data.claims as { sub: string; email?: string };
  const user = { userId: claims.sub, email: claims.email ?? null };
  enrichContext({ userId: user.userId });
  return user;
});

export async function requireUser(): Promise<AuthUser> {
  const user = await getAuthUser();
  if (!user) throw unauthorized();
  return user;
}

interface MembershipRow {
  id: string;
  name: string;
  slug: string;
  plan_id: string;
  plan_name: string;
  status: string;
  trial_ends_at: Date | null;
  widget_key: string;
  role: TenantRole;
  limits: PlanLimits;
}

export const listMemberships = cache(async (user: AuthUser): Promise<TenantSummary[]> => {
  const rows = await withUserTx(user, (tx) => tx<MembershipRow[]>`
    select t.id, t.name, t.slug, t.plan_id, p.name as plan_name, t.status, t.trial_ends_at,
           t.widget_key, m.role, p.limits
    from app.tenant_members m
    join app.tenants t on t.id = m.tenant_id and t.deleted_at is null
    join app.plans p on p.id = t.plan_id
    where m.user_id = ${user.userId}
    order by m.created_at asc
  `);
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    slug: r.slug,
    planId: r.plan_id,
    planName: r.plan_name,
    status: r.status,
    trialEndsAt: r.trial_ends_at ? r.trial_ends_at.toISOString() : null,
    widgetKey: r.widget_key,
    role: r.role,
    limits: r.limits ?? {},
  }));
});

/**
 * Resolve the tenant the user is acting on. The active tenant comes from a cookie (or
 * an explicit id) but is ALWAYS re-validated against the user's memberships; a forged
 * cookie can never select a tenant the user does not belong to.
 */
export async function resolveTenantContext(requestedTenantId?: string | null): Promise<TenantContext | null> {
  const user = await getAuthUser();
  if (!user) return null;
  const memberships = await listMemberships(user);
  if (memberships.length === 0) return null;

  let wanted = requestedTenantId ?? null;
  if (!wanted) {
    const store = await cookies();
    wanted = store.get(ACTIVE_TENANT_COOKIE)?.value ?? null;
  }
  const tenant = memberships.find((m) => m.id === wanted) ?? memberships[0];
  enrichContext({ tenantId: tenant.id, userId: user.userId });
  return { user, tenant, role: tenant.role, memberships };
}

export async function requireTenantContext(
  roles?: TenantRole[],
  requestedTenantId?: string | null,
): Promise<TenantContext> {
  const user = await getAuthUser();
  if (!user) throw unauthorized();
  const ctx = await resolveTenantContext(requestedTenantId);
  if (!ctx) throw forbidden("You are not a member of any business yet");
  if (ctx.tenant.status === "suspended" || ctx.tenant.status === "cancelled") {
    throw forbidden("This business account is suspended. Please contact support.");
  }
  if (roles && !roles.includes(ctx.role)) throw forbidden();
  return ctx;
}

export const isPlatformAdmin = cache(async (user: AuthUser): Promise<boolean> => {
  const rows = await withUserTx(user, (tx) => tx<{ ok: boolean }[]>`select app.is_platform_admin() as ok`);
  return rows[0]?.ok === true;
});

export async function requirePlatformAdmin(): Promise<AuthUser> {
  const user = await requireUser();
  if (!(await isPlatformAdmin(user))) throw forbidden("Platform administrator access required");
  return user;
}

export function canManage(role: TenantRole): boolean {
  return role === "owner" || role === "admin";
}
