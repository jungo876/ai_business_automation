import { requirePageContext } from "@/server/auth/page";
import { listLeads } from "@/server/services/leads";
import { listMembers } from "@/server/services/tenants";
import { PageHeader } from "@/components/ui/feedback";
import { buttonClass } from "@/components/ui/button";
import { canManage } from "@/server/auth/session";
import { LeadsTable } from "./leads-table";
import { ImportLeadsButton } from "./import-dialog";

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx, actor } = await requirePageContext();
  const [initial, members] = await Promise.all([listLeads(actor, { limit: 25 }), listMembers(actor)]);
  return (
    <>
      <PageHeader
        title="Leads"
        description="Every enquiry from your website, chatbot and team in one place."
        actions={
          canManage(ctx.role) && (
            <>
              <ImportLeadsButton />
              <a href="/api/v1/leads/export" className={buttonClass("outline", "sm")} download>
                Export CSV
              </a>
            </>
          )
        }
      />
      <LeadsTable
        initial={initial}
        members={members.map((m) => ({ userId: m.userId, name: m.fullName || m.email }))}
        openNew={sp.new === "1"}
      />
    </>
  );
}
