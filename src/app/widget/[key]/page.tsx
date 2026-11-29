import type { Metadata } from "next";
import { isTenantActive, resolveWidgetTenant } from "@/server/services/tenants";
import { WidgetLoader } from "./widget-loader";

export const metadata: Metadata = { title: "Chat", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function WidgetPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  const tenant = await resolveWidgetTenant(key);
  if (!tenant || !isTenantActive(tenant.status) || !tenant.ai.widgetEnabled) {
    return (
      <div className="flex h-screen items-center justify-center bg-white p-6 text-center text-sm text-slate-500">
        This chat is currently unavailable.
      </div>
    );
  }
  return (
    <WidgetLoader
      widgetKey={key}
      businessName={tenant.name}
      assistantName={tenant.ai.assistantName}
      welcome={tenant.ai.welcomeMessage}
      color={tenant.ai.widgetColor}
      leadCaptureEnabled={tenant.ai.leadCaptureEnabled}
    />
  );
}
