import { requirePageContext } from "@/server/auth/page";
import { listOutbound, listRuns, listWorkflows } from "@/server/automation/workflows";
import { canManage } from "@/server/auth/session";
import { env } from "@/server/config/env";
import { PageHeader } from "@/components/ui/feedback";
import { AutomationsView } from "./automations-view";

export default async function AutomationsPage() {
  const { ctx, actor } = await requirePageContext();
  const [workflows, runs, outbound] = await Promise.all([listWorkflows(actor), listRuns(actor, 30), listOutbound(actor, 30)]);
  const e = env();
  return (
    <>
      <PageHeader title="Automations" description="Follow up with every lead automatically by email and WhatsApp." />
      <AutomationsView
        initialWorkflows={workflows}
        runs={runs.map((r) => ({ ...r, created_at: r.created_at.toISOString(), updated_at: r.updated_at.toISOString() }))}
        outbound={outbound.map((o) => ({ ...o, created_at: o.created_at.toISOString(), sent_at: o.sent_at?.toISOString() ?? null }))}
        canManage={canManage(ctx.role)}
        whatsappEnabled={Boolean(ctx.tenant.limits.whatsapp_enabled)}
        providers={{ email: e.EMAIL_PROVIDER, whatsapp: e.WHATSAPP_PROVIDER }}
        workflowLimit={ctx.tenant.limits.workflows ?? null}
      />
    </>
  );
}
