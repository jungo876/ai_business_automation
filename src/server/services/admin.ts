import type { z } from "zod";
import { withServiceTx, withUserTx, type DbUser } from "../db/client";
import { notFound } from "../http/errors";
import { queueStats, retryDeadJob } from "../jobs/queue";
import { aiStatus } from "../ai/registry";
import { metricsSnapshot } from "../observability/metrics";
import { pingRedis } from "../cache/redis";
import { audit } from "./audit";
import { invalidateWidgetCache } from "./tenants";
import type { adminTenantUpdateSchema, planSchema } from "@/lib/validation";

/**
 * Platform-administrator operations (the SaaS operator, not a tenant). Reads go
 * through RLS policies that grant platform admins visibility of tenants/plans/audit
 * logs; privileged writes use SECURITY DEFINER functions that re-check the role.
 */

export async function listTenants(admin: DbUser, q?: string) {
  return withUserTx(admin, (tx) => tx<
    {
      id: string; name: string; slug: string; plan_id: string; status: string; trial_ends_at: Date | null;
      created_at: Date; members: number; leads_month: number; ai_month: number; owner_email: string | null;
    }[]
  >`
    select t.id, t.name, t.slug, t.plan_id, t.status, t.trial_ends_at, t.created_at,
           (select count(*)::int from app.tenant_members m where m.tenant_id = t.id) as members,
           coalesce((select value::int from app.usage_counters u where u.tenant_id = t.id and u.metric = 'leads'
                     and u.period = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM')), 0) as leads_month,
           coalesce((select value::int from app.usage_counters u where u.tenant_id = t.id and u.metric = 'ai_messages'
                     and u.period = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM')), 0) as ai_month,
           (select p.email from app.tenant_members m join app.profiles p on p.user_id = m.user_id
             where m.tenant_id = t.id and m.role = 'owner' order by m.created_at limit 1) as owner_email
    from app.tenants t
    where t.deleted_at is null
      ${q ? tx`and (t.name ilike ${"%" + q.replace(/[\\%_]/g, "\\$&") + "%"} or t.slug ilike ${"%" + q.replace(/[\\%_]/g, "\\$&") + "%"})` : tx``}
    order by t.created_at desc
    limit 500`);
}

export async function updateTenantAdmin(admin: DbUser, tenantId: string, input: z.infer<typeof adminTenantUpdateSchema>) {
  await withUserTx(admin, (tx) => tx`
    select app.admin_update_tenant(${tenantId}, ${input.planId ?? null}, ${input.status ?? null},
                                   ${input.trialEndsAt ?? null}::timestamptz)`);
  invalidateWidgetCache();
}

export async function listPlans(user: DbUser) {
  return withUserTx(user, (tx) => tx<
    { id: string; name: string; description: string; price_inr_monthly: number; limits: Record<string, unknown>; features: string[]; is_active: boolean; is_public: boolean; sort_order: number }[]
  >`select id, name, description, price_inr_monthly, limits, features, is_active, is_public, sort_order
    from app.plans order by sort_order, id`);
}

/** Public pricing page: active, public plans only. No auth required. */
export async function publicPlans() {
  return withServiceTx((tx) => tx<
    { id: string; name: string; description: string; price_inr_monthly: number; limits: Record<string, unknown>; features: string[] }[]
  >`select id, name, description, price_inr_monthly, limits, features from app.plans
    where is_active and is_public order by sort_order, id`);
}

export async function upsertPlan(admin: DbUser, input: z.infer<typeof planSchema>) {
  return withUserTx(admin, async (tx) => {
    const existing = await tx`select id from app.plans where id = ${input.id}`;
    if (existing.length) {
      await tx`update app.plans set name = ${input.name}, description = ${input.description},
        price_inr_monthly = ${input.priceInrMonthly}, limits = ${JSON.stringify(input.limits)}::jsonb,
        features = ${input.features}::text[], is_active = ${input.isActive}, is_public = ${input.isPublic},
        sort_order = ${input.sortOrder}
        where id = ${input.id}`;
    } else {
      await tx`insert into app.plans (id, name, description, price_inr_monthly, limits, features, is_active, is_public, sort_order)
        values (${input.id}, ${input.name}, ${input.description}, ${input.priceInrMonthly},
                ${JSON.stringify(input.limits)}::jsonb, ${input.features}::text[], ${input.isActive}, ${input.isPublic},
                ${input.sortOrder})`;
    }
    await audit(tx, {
      tenantId: null,
      actorUserId: admin.userId,
      actorType: "platform_admin",
      action: existing.length ? "plan.update" : "plan.create",
      entityType: "plan",
      entityId: input.id,
    });
  });
}

export async function systemOverview(admin: DbUser) {
  const [db, jobs, aiTotals, recentFailures, redis, metrics] = await Promise.all([
    withUserTx(admin, (tx) => tx<{ tenants: number; users: number; leads_24h: number; messages_24h: number; db_size: string }[]>`
      select (select count(*)::int from app.tenants where deleted_at is null) as tenants,
             (select count(*)::int from app.profiles) as users,
             (select count(*)::int from app.audit_logs where action in ('lead.create', 'lead.capture')
                and created_at > now() - interval '24 hours') as leads_24h,
             (select count(*)::int from app.ai_usage where kind = 'chat' and created_at > now() - interval '24 hours') as messages_24h,
             pg_size_pretty(pg_database_size(current_database())) as db_size`),
    withServiceTx((tx) => queueStats(tx)),
    withUserTx(admin, (tx) => tx<{ provider: string; model: string; requests: number; failures: number; tokens_in: string; tokens_out: string; cost: string; p95: number | null }[]>`
      select provider, model, count(*)::int as requests, count(*) filter (where not success)::int as failures,
             coalesce(sum(prompt_tokens), 0)::text as tokens_in, coalesce(sum(completion_tokens), 0)::text as tokens_out,
             coalesce(sum(cost_usd), 0)::text as cost,
             percentile_cont(0.95) within group (order by latency_ms) as p95
      from app.ai_usage where created_at > now() - interval '24 hours'
      group by provider, model order by requests desc`),
    withServiceTx((tx) => tx<{ id: string; type: string; status: string; attempts: number; last_error: string | null; tenant_id: string | null; updated_at: Date }[]>`
      select id::text, type, status, attempts, last_error, tenant_id, updated_at from app.jobs
      where status in ('dead', 'failed') order by updated_at desc limit 25`),
    pingRedis(),
    metricsSnapshot(),
  ]);
  return {
    totals: db[0],
    jobs,
    ai: aiTotals.map((a) => ({
      provider: a.provider,
      model: a.model,
      requests: a.requests,
      failures: a.failures,
      tokensIn: Number(a.tokens_in),
      tokensOut: Number(a.tokens_out),
      costUsd: Number(a.cost),
      p95Ms: a.p95 === null ? null : Math.round(a.p95),
    })),
    recentFailures,
    redis,
    aiProviders: aiStatus(),
    instanceMetrics: metrics,
  };
}

export async function retryJob(admin: DbUser, jobId: string) {
  if (!/^\d+$/.test(jobId)) throw notFound("Job");
  const ok = await withServiceTx((tx) => retryDeadJob(tx, jobId));
  if (!ok) throw notFound("Job");
  await withUserTx(admin, (tx) => audit(tx, { tenantId: null, actorUserId: admin.userId, actorType: "platform_admin", action: "job.retry", entityType: "job", entityId: jobId }));
}

export async function listEnquiries(admin: DbUser) {
  return withUserTx(admin, (tx) => tx<
    { id: string; name: string; email: string; phone: string | null; company: string | null; message: string; plan_interest: string | null; status: string; created_at: Date }[]
  >`select id, name, email, phone, company, message, plan_interest, status, created_at
    from app.enquiries order by created_at desc limit 200`);
}

export async function auditLog(user: DbUser, opts: { tenantId?: string; limit?: number; before?: string }) {
  const limit = Math.min(opts.limit ?? 100, 200);
  return withUserTx(user, (tx) => tx<
    { id: string; tenant_id: string | null; actor_type: string; action: string; entity_type: string | null; entity_id: string | null; request_id: string | null; metadata: Record<string, unknown>; created_at: Date; actor_email: string | null }[]
  >`
    select a.id::text, a.tenant_id, a.actor_type, a.action, a.entity_type, a.entity_id, a.request_id, a.metadata,
           a.created_at, p.email as actor_email
    from app.audit_logs a left join app.profiles p on p.user_id = a.actor_user_id
    where true
      ${opts.tenantId ? tx`and a.tenant_id = ${opts.tenantId}` : tx``}
      ${opts.before && /^\d+$/.test(opts.before) ? tx`and a.id < ${opts.before}::bigint` : tx``}
    order by a.id desc limit ${limit}`);
}
