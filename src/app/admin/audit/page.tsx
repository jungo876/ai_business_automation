import { requirePlatformAdminPage } from "@/server/auth/page";
import { auditLog } from "@/server/services/admin";
import { Card } from "@/components/ui/card";
import { Badge, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";

export default async function AdminAuditPage() {
  const user = await requirePlatformAdminPage();
  const rows = await auditLog(user, { limit: 200 });
  return (
    <>
      <PageHeader title="Platform audit log" description="Most recent 200 events across all businesses (metadata only; no message content)." />
      <Card className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">When</th>
              <th className="px-4 py-3">Action</th>
              <th className="px-4 py-3">Actor</th>
              <th className="px-4 py-3">Tenant</th>
              <th className="px-4 py-3">Request</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="whitespace-nowrap px-4 py-2 text-xs text-slate-500">{formatDateTime(r.created_at)}</td>
                <td className="px-4 py-2"><code className="rounded bg-slate-100 px-1.5 py-0.5 text-xs">{r.action}</code></td>
                <td className="px-4 py-2 text-xs">{r.actor_email ?? <Badge tone="gray">{r.actor_type}</Badge>}</td>
                <td className="px-4 py-2 font-mono text-xs text-slate-500">{r.tenant_id?.slice(0, 8) ?? "—"}</td>
                <td className="px-4 py-2 font-mono text-xs text-slate-400">{r.request_id?.slice(0, 8) ?? ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}
