import { NextResponse } from "next/server";
import { route } from "@/server/http/handler";
import { notFound } from "@/server/http/errors";
import { isTenantActive, resolveWidgetTenant } from "@/server/services/tenants";
import { preflight, withCors } from "@/server/http/public";

/** Public widget configuration (branding + welcome message). No sensitive data. */
export const GET = route<{ key: string }, "none">(
  { name: "public.widget_config", auth: "none", cors: true, rateLimit: (ctx) => [["public_widget_config_ip", ctx.ip]] },
  async (ctx) => {
    const t = await resolveWidgetTenant(ctx.params.key);
    if (!t || !isTenantActive(t.status) || !t.ai.widgetEnabled) throw notFound("Widget");
    const res = NextResponse.json(
      {
        businessName: t.name,
        assistantName: t.ai.assistantName,
        welcomeMessage: t.ai.welcomeMessage,
        color: t.ai.widgetColor,
        leadCaptureEnabled: t.ai.leadCaptureEnabled,
      },
      { headers: { "cache-control": "public, max-age=60" } },
    );
    return withCors(res, ctx.req);
  },
);

export function OPTIONS(req: Request) {
  return preflight(req);
}
