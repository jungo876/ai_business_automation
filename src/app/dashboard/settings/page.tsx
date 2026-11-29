import { requirePageContext } from "@/server/auth/page";
import { canManage } from "@/server/auth/session";
import { getTenantSettings, listMembers } from "@/server/services/tenants";
import { aiUsageSummary, getAiSettings } from "@/server/services/ai-settings";
import { aiStatus } from "@/server/ai/registry";
import { env } from "@/server/config/env";
import { PageHeader } from "@/components/ui/feedback";
import { SettingsView } from "./settings-view";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx, actor } = await requirePageContext();
  const [business, ai, usage, members] = await Promise.all([
    getTenantSettings(actor),
    getAiSettings(actor),
    aiUsageSummary(actor, 30),
    listMembers(actor),
  ]);
  return (
    <>
      <PageHeader title="Settings" description={`Manage ${ctx.tenant.name}`} />
      <SettingsView
        tab={sp.tab ?? "business"}
        business={business}
        ai={ai}
        usage={usage}
        providers={aiStatus()}
        members={members}
        currentUserId={ctx.user.userId}
        role={ctx.role}
        canManage={canManage(ctx.role)}
        appUrl={env().APP_URL}
        plan={{ name: ctx.tenant.planName, limits: ctx.tenant.limits, status: ctx.tenant.status }}
      />
    </>
  );
}
