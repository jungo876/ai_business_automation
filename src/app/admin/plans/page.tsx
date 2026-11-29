import { requirePlatformAdminPage } from "@/server/auth/page";
import { listPlans } from "@/server/services/admin";
import { PageHeader } from "@/components/ui/feedback";
import { PlansEditor } from "./plans-editor";

export default async function AdminPlansPage() {
  const user = await requirePlatformAdminPage();
  const plans = await listPlans(user);
  return (
    <>
      <PageHeader title="Subscription plans" description="Prices (INR/month) and limits enforced across the platform. Changes apply immediately." />
      <PlansEditor
        plans={plans.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          priceInrMonthly: p.price_inr_monthly,
          limits: p.limits,
          features: p.features,
          isActive: p.is_active,
          isPublic: p.is_public,
          sortOrder: p.sort_order,
        }))}
      />
    </>
  );
}
