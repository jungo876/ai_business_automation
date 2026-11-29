import { requirePlatformAdminPage } from "@/server/auth/page";
import { listEnquiries } from "@/server/services/admin";
import { Card } from "@/components/ui/card";
import { Badge, EmptyState, PageHeader } from "@/components/ui/feedback";
import { formatDateTime } from "@/lib/utils";

export default async function EnquiriesPage() {
  const user = await requirePlatformAdminPage();
  const rows = await listEnquiries(user);
  return (
    <>
      <PageHeader title="Sales enquiries" description="Submissions from the marketing site contact form." />
      <Card>
        {rows.length === 0 ? (
          <EmptyState title="No enquiries yet" />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((e) => (
              <li key={e.id} className="px-5 py-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-medium">{e.name}{e.company ? ` · ${e.company}` : ""}</p>
                  <div className="flex items-center gap-2">
                    {e.plan_interest && <Badge tone="brand">{e.plan_interest}</Badge>}
                    <span className="text-xs text-slate-500">{formatDateTime(e.created_at)}</span>
                  </div>
                </div>
                <p className="text-xs text-slate-500">
                  <a href={`mailto:${e.email}`} className="hover:underline">{e.email}</a>
                  {e.phone && <> · <a href={`tel:${e.phone}`} className="hover:underline">{e.phone}</a></>}
                </p>
                <p className="mt-2 whitespace-pre-wrap text-slate-700">{e.message}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
