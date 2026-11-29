import { withUserTx } from "../db/client";
import type { Actor } from "./context";
import type { LeadSource, LeadStatus } from "@/lib/types";

export interface Overview {
  totals: {
    leads: number;
    leads30d: number;
    leadsPrev30d: number;
    won30d: number;
    pipelineValue: number;
    wonValue30d: number;
    customers: number;
    conversations30d: number;
    aiAnswered30d: number;
  };
  conversionRate30d: number;
  byStatus: Array<{ status: LeadStatus; count: number }>;
  bySource: Array<{ source: LeadSource; count: number }>;
  daily: Array<{ day: string; leads: number; won: number }>;
  usage: { period: string; metric: string; value: number }[];
}

/**
 * Dashboard analytics. Each query is tenant-scoped and served by the
 * (tenant_id, created_at) / (tenant_id, status) indexes. For very large tenants these
 * would move to a nightly rollup table (see PERFORMANCE.md).
 */
export async function overview(actor: Actor, days = 30): Promise<Overview> {
  return withUserTx(actor.user, async (tx) => {
    const t = actor.tenantId;
    const [totals] = await tx<
      {
        leads: number;
        leads_30d: number;
        leads_prev_30d: number;
        won_30d: number;
        pipeline_value: string;
        won_value_30d: string;
      }[]
    >`
      select
        count(*)::int as leads,
        count(*) filter (where created_at > now() - make_interval(days => ${days}))::int as leads_30d,
        count(*) filter (where created_at <= now() - make_interval(days => ${days})
                           and created_at > now() - make_interval(days => ${days * 2}))::int as leads_prev_30d,
        count(*) filter (where status = 'won' and updated_at > now() - make_interval(days => ${days}))::int as won_30d,
        coalesce(sum(deal_value) filter (where status in ('new','contacted','qualified','proposal')), 0)::text as pipeline_value,
        coalesce(sum(deal_value) filter (where status = 'won' and updated_at > now() - make_interval(days => ${days})), 0)::text as won_value_30d
      from app.leads where tenant_id = ${t} and deleted_at is null`;

    const [counts] = await tx<{ customers: number; conversations: number; answered: number }[]>`
      select
        (select count(*)::int from app.customers where tenant_id = ${t} and deleted_at is null) as customers,
        (select count(*)::int from app.conversations where tenant_id = ${t}
           and created_at > now() - make_interval(days => ${days})) as conversations,
        (select count(*)::int from app.messages where tenant_id = ${t} and role = 'assistant'
           and created_at > now() - make_interval(days => ${days})) as answered`;

    const byStatus = await tx<{ status: LeadStatus; count: number }[]>`
      select status, count(*)::int as count from app.leads
      where tenant_id = ${t} and deleted_at is null group by status`;
    const bySource = await tx<{ source: LeadSource; count: number }[]>`
      select source, count(*)::int as count from app.leads
      where tenant_id = ${t} and deleted_at is null and created_at > now() - make_interval(days => ${days})
      group by source order by count desc`;
    const daily = await tx<{ day: string; leads: number; won: number }[]>`
      select to_char(d.day, 'YYYY-MM-DD') as day,
             coalesce(count(l.id), 0)::int as leads,
             coalesce(count(l.id) filter (where l.status = 'won'), 0)::int as won
      from generate_series(
             date_trunc('day', now() at time zone 'Asia/Kolkata') - make_interval(days => ${days - 1}),
             date_trunc('day', now() at time zone 'Asia/Kolkata'),
             interval '1 day') as d(day)
      left join app.leads l
        on l.tenant_id = ${t} and l.deleted_at is null
       and date_trunc('day', l.created_at at time zone 'Asia/Kolkata') = d.day
      group by d.day order by d.day`;
    const usage = await tx<{ period: string; metric: string; value: string }[]>`
      select period, metric, value::text from app.usage_counters
      where tenant_id = ${t} and period = to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM')`;

    const decided = byStatus.reduce((acc, r) => (r.status === "won" || r.status === "lost" ? acc + r.count : acc), 0);
    const won = byStatus.find((r) => r.status === "won")?.count ?? 0;

    return {
      totals: {
        leads: totals.leads,
        leads30d: totals.leads_30d,
        leadsPrev30d: totals.leads_prev_30d,
        won30d: totals.won_30d,
        pipelineValue: Number(totals.pipeline_value),
        wonValue30d: Number(totals.won_value_30d),
        customers: counts.customers,
        conversations30d: counts.conversations,
        aiAnswered30d: counts.answered,
      },
      conversionRate30d: decided > 0 ? won / decided : 0,
      byStatus,
      bySource,
      daily,
      usage: usage.map((u) => ({ period: u.period, metric: u.metric, value: Number(u.value) })),
    };
  });
}

export async function recentActivity(actor: Actor, limit = 20) {
  return withUserTx(actor.user, (tx) => tx<
    { id: string; type: string; body: string; lead_id: string | null; lead_name: string | null; actor_name: string | null; created_at: Date }[]
  >`
    select a.id, a.type, a.body, a.lead_id, l.name as lead_name, p.full_name as actor_name, a.created_at
    from app.activities a
    left join app.leads l on l.id = a.lead_id
    left join app.profiles p on p.user_id = a.actor_user_id
    where a.tenant_id = ${actor.tenantId}
    order by a.created_at desc limit ${limit}`);
}
