import type { Metadata } from "next";
import { headers } from "next/headers";
import { isTenantActive, resolveWidgetTenant } from "@/server/services/tenants";
import { isEmbedAllowed, issueWidgetToken } from "@/server/services/widget-token";
import { env } from "@/server/config/env";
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
  // Which website embeds this iframe? (Referer of the iframe request.)
  const appOrigin = new URL(env().APP_URL).origin;
  const referer = (await headers()).get("referer");
  let embedOrigin: string | null = null;
  try {
    embedOrigin = referer ? new URL(referer).origin : null;
  } catch {
    embedOrigin = null;
  }
  if (!isEmbedAllowed(embedOrigin, tenant.allowedOrigins, appOrigin)) {
    return (
      <div className="flex h-screen items-center justify-center bg-white p-6 text-center text-sm text-slate-500">
        This chat is not enabled for this website.
      </div>
    );
  }
  const token = issueWidgetToken(key, embedOrigin ?? appOrigin);

  return (
    <WidgetLoader
      widgetKey={key}
      widgetToken={token}
      businessName={tenant.name}
      assistantName={tenant.ai.assistantName}
      welcome={tenant.ai.welcomeMessage}
      color={tenant.ai.widgetColor}
      leadCaptureEnabled={tenant.ai.leadCaptureEnabled}
      language={tenant.ai.language}
    />
  );
}
