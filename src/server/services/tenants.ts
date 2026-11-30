import { createHash, randomBytes } from "node:crypto";
import type { z } from "zod";
import { withServiceTx, withUserTx, type DbUser, jsonb } from "../db/client";
import { badRequest, conflict, forbidden, notFound, quotaExceeded } from "../http/errors";
import { enqueueJob } from "../jobs/queue";
import { audit } from "./audit";
import { assertCanManage, type Actor } from "./context";
import type { PlanLimits, TenantRole } from "@/lib/types";
import { slugify, type inviteSchema, type onboardingSchema, type tenantSettingsSchema } from "@/lib/validation";

export interface TenantSettings {
  name: string;
  slug: string;
  widgetKey: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  industry: string | null;
  notifyEmails: string[];
  allowedOrigins: string[];
}

export async function createTenantForUser(
  user: DbUser,
  input: z.infer<typeof onboardingSchema>,
): Promise<string> {
  const base = slugify(input.businessName) || "business";
  const settings = {
    industry: input.industry,
    phone: input.phone,
    website: input.website,
    city: input.city,
    notifyEmails: user.email ? [user.email] : [],
    allowedOrigins: [],
  };
  // Retry with a random suffix if the slug is taken.
  for (let attempt = 0; attempt < 5; attempt++) {
    const slug = attempt === 0 ? base.padEnd(3, "x") : `${base.slice(0, 34)}-${randomBytes(3).toString("hex")}`;
    try {
      const [row] = await withUserTx(user, (tx) => tx<{ id: string }[]>`
        select app.create_tenant(${input.businessName}, ${slug}, ${jsonb(settings)}) as id`);
      return row.id;
    } catch (err) {
      if ((err as { code?: string }).code === "23505") continue;
      throw err;
    }
  }
  throw conflict("Could not allocate a unique business URL; try a different name");
}

export async function getTenantSettings(actor: Actor): Promise<TenantSettings> {
  const rows = await withUserTx(actor.user, (tx) => tx<
    { name: string; slug: string; widget_key: string; settings: Record<string, unknown> }[]
  >`select name, slug, widget_key, settings from app.tenants where id = ${actor.tenantId}`);
  const t = rows[0];
  if (!t) throw notFound("Business");
  const s = t.settings ?? {};
  const str = (k: string) => (typeof s[k] === "string" ? (s[k] as string) : null);
  const arr = (k: string) => (Array.isArray(s[k]) ? (s[k] as string[]) : []);
  return {
    name: t.name,
    slug: t.slug,
    widgetKey: t.widget_key,
    phone: str("phone"),
    email: str("email"),
    website: str("website"),
    address: str("address"),
    city: str("city"),
    industry: str("industry"),
    notifyEmails: arr("notifyEmails"),
    allowedOrigins: arr("allowedOrigins"),
  };
}

export async function updateTenantSettings(
  actor: Actor,
  patch: z.infer<typeof tenantSettingsSchema>,
): Promise<TenantSettings> {
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const { name, ...rest } = patch;
    const patchObj = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
    const rows = await tx`
      update app.tenants set
        name = coalesce(${name ?? null}, name),
        settings = settings || ${jsonb(patchObj)}
      where id = ${actor.tenantId} returning id`;
    if (!rows.length) throw forbidden();
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "tenant.settings_update",
      entityType: "tenant",
      entityId: actor.tenantId,
      ipHash: actor.ipHash,
      metadata: { fields: Object.keys(patch) },
    });
  });
  return getTenantSettings(actor);
}

export async function rotateWidgetKey(actor: Actor): Promise<string> {
  assertCanManage(actor);
  const [row] = await withUserTx(actor.user, (tx) => tx<{ key: string }[]>`
    select app.rotate_widget_key(${actor.tenantId}) as key`);
  return row.key;
}

// ---------------------------------------------------------------------------
// Members & invitations
// ---------------------------------------------------------------------------
export interface Member {
  userId: string;
  email: string;
  fullName: string;
  role: TenantRole;
  joinedAt: string;
}

export async function listMembers(actor: Actor): Promise<Member[]> {
  const rows = await withUserTx(actor.user, (tx) => tx<
    { user_id: string; email: string; full_name: string; role: TenantRole; created_at: Date }[]
  >`
    select m.user_id, p.email, p.full_name, m.role, m.created_at
    from app.tenant_members m join app.profiles p on p.user_id = m.user_id
    where m.tenant_id = ${actor.tenantId}
    order by case m.role when 'owner' then 0 when 'admin' then 1 else 2 end, m.created_at`);
  return rows.map((r) => ({
    userId: r.user_id,
    email: r.email,
    fullName: r.full_name,
    role: r.role,
    joinedAt: r.created_at.toISOString(),
  }));
}

export async function updateMemberRole(actor: Actor, userId: string, role: TenantRole): Promise<void> {
  assertCanManage(actor);
  if (role === "owner" && actor.role !== "owner") throw forbidden("Only owners can grant the owner role");
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`update app.tenant_members set role = ${role}
      where tenant_id = ${actor.tenantId} and user_id = ${userId} returning user_id`;
    if (!rows.length) throw notFound("Member");
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "member.role_change", entityType: "user", entityId: userId, ipHash: actor.ipHash, metadata: { role } });
  });
}

export async function removeMember(actor: Actor, userId: string): Promise<void> {
  if (userId === actor.user.userId) {
    // Leaving a business: delete + audit atomically in one service transaction, scoped to
    // the caller's own membership (RLS would otherwise reject the audit row after leaving).
    await withServiceTx(async (tx) => {
      const rows = await tx`delete from app.tenant_members
        where tenant_id = ${actor.tenantId} and user_id = ${actor.user.userId} returning user_id`;
      if (!rows.length) throw notFound("Member");
      await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "member.leave", entityType: "user", entityId: userId, ipHash: actor.ipHash });
    });
    return;
  }
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`delete from app.tenant_members where tenant_id = ${actor.tenantId} and user_id = ${userId} returning user_id`;
    if (!rows.length) throw notFound("Member");
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "member.remove", entityType: "user", entityId: userId, ipHash: actor.ipHash });
  });
}

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function inviteMember(actor: Actor, input: z.infer<typeof inviteSchema>): Promise<{ id: string }> {
  assertCanManage(actor);
  return withUserTx(actor.user, async (tx) => {
    const [{ members }] = await tx<{ members: number }[]>`
      select (select count(*) from app.tenant_members where tenant_id = ${actor.tenantId})::int
           + (select count(*) from app.tenant_invitations where tenant_id = ${actor.tenantId}
                and accepted_at is null and expires_at > now())::int as members`;
    const limit = actor.limits.members;
    if (limit != null && members >= limit) throw quotaExceeded("Your plan's team member limit has been reached");

    const existing = await tx`
      select 1 from app.tenant_members m join app.profiles p on p.user_id = m.user_id
      where m.tenant_id = ${actor.tenantId} and lower(p.email) = ${input.email}`;
    if (existing.length) throw conflict("This person is already a member");

    const token = randomBytes(32).toString("base64url");
    const [row] = await tx<{ id: string }[]>`
      insert into app.tenant_invitations (tenant_id, email, role, token_hash, invited_by, expires_at)
      values (${actor.tenantId}, ${input.email}, ${input.role}, ${hashToken(token)}, ${actor.user.userId},
              now() + interval '7 days')
      returning id`;
    // The raw token only travels in the job payload (service-only table) and is purged after sending.
    await enqueueJob(tx, {
      tenantId: actor.tenantId,
      type: "notification.invite",
      payload: { invitationId: row.id, token },
      idempotencyKey: `invite:${row.id}`,
    });
    await audit(tx, { tenantId: actor.tenantId, actorUserId: actor.user.userId, actorType: "user", action: "member.invite", entityType: "invitation", entityId: row.id, ipHash: actor.ipHash, metadata: { role: input.role } });
    return { id: row.id };
  });
}

export async function listInvitations(actor: Actor) {
  assertCanManage(actor);
  return withUserTx(actor.user, (tx) => tx<{ id: string; email: string; role: string; expires_at: Date; created_at: Date }[]>`
    select id, email, role, expires_at, created_at from app.tenant_invitations
    where tenant_id = ${actor.tenantId} and accepted_at is null and expires_at > now()
    order by created_at desc`);
}

export async function revokeInvitation(actor: Actor, id: string): Promise<void> {
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`delete from app.tenant_invitations where tenant_id = ${actor.tenantId} and id = ${id} returning id`;
    if (!rows.length) throw notFound("Invitation");
  });
}

export async function acceptInvitation(user: DbUser, token: string): Promise<string> {
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) throw badRequest("Invalid invitation link");
  const [row] = await withUserTx(user, (tx) => tx<{ id: string }[]>`
    select app.accept_invitation(${hashToken(token)}) as id`);
  return row.id;
}

// ---------------------------------------------------------------------------
// Public tenant resolution (widget key). Cached briefly per process.
// ---------------------------------------------------------------------------
export interface WidgetTenant {
  id: string;
  name: string;
  status: string;
  limits: PlanLimits;
  allowedOrigins: string[];
  ai: {
    assistantName: string;
    welcomeMessage: string;
    widgetEnabled: boolean;
    widgetColor: string;
    leadCaptureEnabled: boolean;
    language: "en" | "hi";
  };
}

const widgetCache = new Map<string, { at: number; value: WidgetTenant | null }>();
const WIDGET_CACHE_MS = 30_000;

export async function resolveWidgetTenant(widgetKey: string): Promise<WidgetTenant | null> {
  if (!/^wk_[a-f0-9]{64}$/.test(widgetKey)) return null;
  const hit = widgetCache.get(widgetKey);
  if (hit && Date.now() - hit.at < WIDGET_CACHE_MS) return hit.value;

  const rows = await withServiceTx((tx) => tx<
    {
      id: string; name: string; status: string; limits: PlanLimits; settings: Record<string, unknown>;
      assistant_name: string; welcome_message: string; widget_enabled: boolean; widget_color: string;
      lead_capture_enabled: boolean; widget_language: "en" | "hi";
    }[]
  >`
    select t.id, t.name, t.status, p.limits, t.settings, s.assistant_name, s.welcome_message,
           s.widget_enabled, s.widget_color, s.lead_capture_enabled, s.widget_language
    from app.tenants t
    join app.plans p on p.id = t.plan_id
    join app.ai_settings s on s.tenant_id = t.id
    where t.widget_key = ${widgetKey} and t.deleted_at is null`);
  const r = rows[0];
  const value: WidgetTenant | null = r
    ? {
        id: r.id,
        name: r.name,
        status: r.status,
        limits: r.limits ?? {},
        allowedOrigins: Array.isArray(r.settings?.allowedOrigins) ? (r.settings.allowedOrigins as string[]) : [],
        ai: {
          assistantName: r.assistant_name,
          welcomeMessage: r.welcome_message,
          widgetEnabled: r.widget_enabled,
          widgetColor: r.widget_color,
          leadCaptureEnabled: r.lead_capture_enabled,
          language: r.widget_language ?? "en",
        },
      }
    : null;
  widgetCache.set(widgetKey, { at: Date.now(), value });
  if (widgetCache.size > 5000) widgetCache.clear();
  return value;
}

export function invalidateWidgetCache() {
  widgetCache.clear();
}

export function isTenantActive(status: string): boolean {
  return status === "trial" || status === "active" || status === "past_due";
}
