import { requirePlatformAdminPage } from "@/server/auth/page";
import { listPlans, listTenants } from "@/server/services/admin";
import { PageHeader } from "@/components/ui/feedback";
import { TenantsTable } from "./tenants-table";

export default async function AdminTenantsPage() {
  const user = await requirePlatformAdminPage();
  const [tenants, plans] = await Promise.all([listTenants(user), listPlans(user)]);
  return (
    <>
      <PageHeader title="Businesses" description="Customer workspaces, their plan, status and this month's usage." />
      <TenantsTable
        tenants={tenants.map((t) => ({
          id: t.id,
          name: t.name,
          slug: t.slug,
          planId: t.plan_id,
          status: t.status,
          trialEndsAt: t.trial_ends_at?.toISOString() ?? null,
          createdAt: t.created_at.toISOString(),
          members: t.members,
          leadsThisMonth: t.leads_month,
          aiThisMonth: t.ai_month,
          ownerEmail: t.owner_email,
        }))}
        plans={plans.map((p) => ({ id: p.id, name: p.name }))}
      />
    </>
  );
}
