import { requirePlatformAdminPage } from "@/server/auth/page";
import { systemOverview } from "@/server/services/admin";
import { Card, CardHeader, Stat } from "@/components/ui/card";
import { Badge, EmptyState, PageHeader } from "@/components/ui/feedback";
import { formatNumber, timeAgo } from "@/lib/utils";
import { RetryJobButton } from "./retry-job";

export default async function AdminOpsPage() {
  const user = await requirePlatformAdminPage();
  const s = await systemOverview(user);
  const sum = (name: string, pred: (l: Record<string, string | number>) => boolean = () => true) =>
    (s.instanceMetrics[name as keyof typeof s.instanceMetrics] as Array<{ value: number; labels: Record<string, string | number> }>)
      ?.filter((v) => pred(v.labels))
      .reduce((a, v) => a + v.value, 0) ?? 0;
  const http5xx = sum("httpRequests", (l) => String(l.status).startsWith("5"));
  const httpTotal = sum("httpRequests");

  return (
    <>
      <PageHeader title="Operations" description="Platform health, background jobs, AI usage and recent failures." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Businesses" value={formatNumber(s.totals.tenants)} hint={`${formatNumber(s.totals.users)} users`} />
        <Stat label="Leads (24h)" value={formatNumber(s.totals.leads_24h)} />
        <Stat label="AI replies (24h)" value={formatNumber(s.totals.messages_24h)} />
        <Stat label="Database size" value={s.totals.db_size} hint={`Redis: ${s.redis}`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Background jobs" description="Queued, running, failed and dead jobs (plus last 24h completions)" />
          {s.jobs.length === 0 ? (
            <EmptyState title="Queue is empty" />
          ) : (
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-4 py-2">Type</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Count</th><th className="px-4 py-2">Oldest</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {s.jobs.map((j) => (
                  <tr key={`${j.type}-${j.status}`}>
                    <td className="px-4 py-2 font-mono text-xs">{j.type}</td>
                    <td className="px-4 py-2"><Badge tone={j.status === "dead" || j.status === "failed" ? "red" : j.status === "queued" ? "amber" : j.status === "running" ? "blue" : "green"}>{j.status}</Badge></td>
                    <td className="px-4 py-2">{j.count}</td>
                    <td className="px-4 py-2 text-xs text-slate-500">{j.oldest ? timeAgo(j.oldest) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card>
          <CardHeader title="AI providers (24h)" description="Tokens, cost estimate, failures and p95 latency" />
          <div className="space-y-1 px-5 pt-3 text-xs text-slate-500">
            {s.aiProviders.chat.map((c, i) => (
              <p key={i}>{i === 0 ? "Primary" : "Fallback"} chat: <strong>{c.provider}/{c.model}</strong> <Badge tone={c.circuit === "closed" ? "green" : "red"}>circuit {c.circuit}</Badge></p>
            ))}
            {s.aiProviders.chat.length === 0 && <p className="text-amber-700">No chat model configured (extractive fallback only)</p>}
            <p>Embeddings: <strong>{s.aiProviders.embeddings ? `${s.aiProviders.embeddings.provider}/${s.aiProviders.embeddings.model}` : "not configured"}</strong></p>
          </div>
          {s.ai.length === 0 ? (
            <EmptyState title="No AI calls in the last 24 hours" />
          ) : (
            <table className="mt-3 min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase text-slate-500">
                <tr><th className="px-4 py-2">Model</th><th className="px-4 py-2">Calls</th><th className="px-4 py-2">Tokens in/out</th><th className="px-4 py-2">Cost</th><th className="px-4 py-2">p95</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {s.ai.map((a) => (
                  <tr key={`${a.provider}-${a.model}`}>
                    <td className="px-4 py-2 text-xs">{a.provider}/{a.model}</td>
                    <td className="px-4 py-2">{a.requests}{a.failures > 0 && <span className="text-red-600"> ({a.failures} failed)</span>}</td>
                    <td className="px-4 py-2 text-xs">{formatNumber(a.tokensIn)} / {formatNumber(a.tokensOut)}</td>
                    <td className="px-4 py-2 text-xs">${a.costUsd.toFixed(4)}</td>
                    <td className="px-4 py-2 text-xs">{a.p95Ms ? `${a.p95Ms} ms` : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Failed & dead jobs" description="Retry once the underlying problem is fixed" />
          {s.recentFailures.length === 0 ? (
            <EmptyState title="No failed jobs" />
          ) : (
            <ul className="divide-y divide-slate-100">
              {s.recentFailures.map((j) => (
                <li key={j.id} className="flex items-start gap-3 px-5 py-3 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-mono text-xs">#{j.id} {j.type} <Badge tone="red">{j.status}</Badge> <span className="text-slate-400">{j.attempts} attempts · {timeAgo(j.updated_at)}</span></p>
                    <p className="mt-1 truncate text-xs text-slate-500">{j.last_error}</p>
                  </div>
                  <RetryJobButton id={j.id} />
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title="This instance" description={`Since ${timeAgo(s.instanceMetrics.processStartedAt)}`} />
          <dl className="space-y-2 px-5 py-4 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">API requests</dt><dd>{formatNumber(httpTotal)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">5xx errors</dt><dd className={http5xx ? "text-red-600" : ""}>{formatNumber(http5xx)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Rate-limited</dt><dd>{formatNumber(sum("rateLimited"))}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Rate-limit store errors</dt><dd>{formatNumber(sum("rateLimitStoreErrors"))}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Jobs processed here</dt><dd>{formatNumber(sum("jobsProcessed"))}</dd></div>
          </dl>
          <p className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500">Per-instance counters. Scrape <code>/api/v1/metrics</code> with Prometheus for fleet-wide dashboards.</p>
        </Card>
      </div>
    </>
  );
}
