import { requirePageContext } from "@/server/auth/page";
import { auditLog } from "@/server/services/admin";
import { Card } from "@/components/ui/card";
import { Badge, EmptyState, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";

export default async function ActivityPage() {
  const { ctx } = await requirePageContext(["owner", "admin"]);
  const rows = await auditLog(ctx.user, { tenantId: ctx.tenant.id, limit: 200 });
  return (
    <>
      <PageHeader title="Activity log" description="An append-only record of important actions in your business (last 200 events)." />
      <Card>
        {rows.length === 0 ? (
          <EmptyState title="No activity recorded yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">When</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">By</th>
                  <th className="hidden px-4 py-3 md:table-cell">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 text-slate-500">{formatDateTime(r.created_at)}</td>
                    <td className="px-4 py-2.5"><code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{r.action}</code></td>
                    <td className="px-4 py-2.5">
                      {r.actor_email ?? <Badge tone={r.actor_type === "public" ? "blue" : "gray"}>{r.actor_type}</Badge>}
                    </td>
                    <td className="hidden max-w-md truncate px-4 py-2.5 font-mono text-xs text-slate-500 md:table-cell">
                      {r.entity_type ? `${r.entity_type} ${r.entity_id?.slice(0, 8) ?? ""}` : ""} {Object.keys(r.metadata ?? {}).length ? JSON.stringify(r.metadata) : ""}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
