import { requirePageContext } from "@/server/auth/page";
import { listCustomers } from "@/server/services/customers";
import { canManage } from "@/server/auth/session";
import { PageHeader } from "@/components/ui/feedback";
import { CustomersView } from "./customers-view";

export default async function CustomersPage() {
  const { ctx, actor } = await requirePageContext();
  const initial = await listCustomers(actor, { limit: 25 });
  return (
    <>
      <PageHeader title="Customers" description="Won leads and existing customers, with GST details and lifetime value." />
      <CustomersView initial={initial} canDelete={canManage(ctx.role)} />
    </>
  );
}
