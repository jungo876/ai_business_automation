import Link from "next/link";
import { ArrowRight, BookOpen, Code2, Users } from "lucide-react";
import { requirePageContext } from "@/server/auth/page";
import { overview, recentActivity } from "@/server/services/analytics";
import { Card, CardBody, CardHeader, Stat } from "@/components/ui/card";
import { EmptyState, Notice, PageHeader } from "@/components/ui/feedback";
import { LeadsTrendChart, SourceBarChart, StatusPieChart } from "@/components/dashboard/charts";
import { buttonClass } from "@/components/ui/button";
import { formatINR, formatNumber, timeAgo } from "@/lib/utils";

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx, actor } = await requirePageContext();
  const [data, activity] = await Promise.all([overview(actor, 30), recentActivity(actor, 12)]);
  const t = data.totals;
  const trend = t.leadsPrev30d > 0 ? ((t.leads30d - t.leadsPrev30d) / t.leadsPrev30d) * 100 : null;
  const aiUsed = data.usage.find((u) => u.metric === "ai_messages")?.value ?? 0;
  const aiLimit = ctx.tenant.limits.ai_messages_per_month;

  return (
    <>
      <PageHeader
        title={`Welcome back`}
        description={`Here's how ${ctx.tenant.name} is doing over the last 30 days.`}
        actions={
          <Link href="/dashboard/leads?new=1" className={buttonClass("primary")}>
            Add lead
          </Link>
        }
      />

      {sp.denied && <div className="mb-6"><Notice tone="red">You don&apos;t have permission to view that page.</Notice></div>}

      {(sp.welcome || t.leads === 0) && (
        <Card className="mb-6 border-brand-200 bg-gradient-to-r from-brand-50 to-white">
          <CardBody className="py-5">
            <h2 className="font-semibold text-slate-900">Get set up in 3 steps</h2>
            <div className="mt-4 grid gap-3 md:grid-cols-3">
              <Link href="/dashboard/knowledge" className="group flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-300">
                <BookOpen className="mt-0.5 h-5 w-5 text-brand-600" aria-hidden />
                <span><span className="block text-sm font-medium">1. Upload your documents</span><span className="text-xs text-slate-500">Price list, FAQs, policies</span></span>
              </Link>
              <Link href="/dashboard/assistant" className="group flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-300">
                <ArrowRight className="mt-0.5 h-5 w-5 text-brand-600" aria-hidden />
                <span><span className="block text-sm font-medium">2. Test your assistant</span><span className="text-xs text-slate-500">Ask it what customers ask you</span></span>
              </Link>
              <Link href="/dashboard/settings?tab=widget" className="group flex items-start gap-3 rounded-xl border border-slate-200 bg-white p-4 hover:border-brand-300">
                <Code2 className="mt-0.5 h-5 w-5 text-brand-600" aria-hidden />
                <span><span className="block text-sm font-medium">3. Add it to your website</span><span className="text-xs text-slate-500">Copy one line of code</span></span>
              </Link>
            </div>
          </CardBody>
        </Card>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="New leads (30 days)" value={formatNumber(t.leads30d)} trend={trend === null ? null : { value: trend }} hint="vs previous 30 days" />
        <Stat label="Won (30 days)" value={formatNumber(t.won30d)} hint={`${(data.conversionRate30d * 100).toFixed(0)}% win rate on closed leads`} />
        <Stat label="Open pipeline value" value={formatINR(t.pipelineValue)} hint={`${formatINR(t.wonValue30d)} won this month`} />
        <Stat
          label="AI replies this month"
          value={formatNumber(aiUsed)}
          hint={aiLimit == null ? "Unlimited plan" : `of ${formatNumber(aiLimit)} included`}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Leads over time" description="New leads per day (IST)" />
          <CardBody>
            <LeadsTrendChart data={data.daily} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Pipeline by status" description={`${formatNumber(t.leads)} leads in total`} />
          <CardBody>
            <StatusPieChart data={data.byStatus} />
          </CardBody>
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader title="Lead sources" description="Last 30 days" />
          <CardBody>
            <SourceBarChart data={data.bySource} />
          </CardBody>
        </Card>
        <Card className="lg:col-span-2">
          <CardHeader
            title="Recent activity"
            action={<Link href="/dashboard/leads" className="text-sm font-medium text-brand-700 hover:underline">View leads</Link>}
          />
          {activity.length === 0 ? (
            <EmptyState icon={<Users className="h-6 w-6" />} title="No activity yet" description="Activity from leads, automations and your team will show up here." />
          ) : (
            <ul className="divide-y divide-slate-100">
              {activity.map((a) => (
                <li key={a.id} className="flex items-start justify-between gap-4 px-5 py-3 text-sm">
                  <div className="min-w-0">
                    <p className="truncate text-slate-800">
                      {a.lead_id ? (
                        <Link href={`/dashboard/leads/${a.lead_id}`} className="font-medium hover:underline">{a.lead_name ?? "Lead"}</Link>
                      ) : null}{" "}
                      <span className="text-slate-600">{a.body || a.type.replace(/_/g, " ")}</span>
                    </p>
                    <p className="text-xs text-slate-400">{a.actor_name ?? (a.type === "workflow" ? "Automation" : "System")}</p>
                  </div>
                  <time className="shrink-0 text-xs text-slate-400" dateTime={a.created_at.toISOString()}>{timeAgo(a.created_at)}</time>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <p className="mt-6 text-xs text-slate-400">Conversations handled by the assistant in the last 30 days: {formatNumber(t.conversations30d)}</p>
    </>
  );
}
