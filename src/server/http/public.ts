import "server-only";
import { timingSafeEqual } from "node:crypto";
import { forbidden, notFound } from "./errors";
import { isTenantActive, resolveWidgetTenant, type WidgetTenant } from "../services/tenants";
import { isEmbedAllowed, verifyWidgetToken } from "../services/widget-token";
import { env } from "../config/env";

/**
 * Helpers for anonymous public endpoints used by the embeddable widget and by lead
 * forms on customers' own websites.
 */
export function corsHeaders(origin: string | null): Record<string, string> {
  return {
    "Access-Control-Allow-Origin": origin ?? "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, x-widget-key, x-widget-token, idempotency-key, x-request-id",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export function preflight(req: Request): Response {
  return new Response(null, { status: 204, headers: corsHeaders(req.headers.get("origin")) });
}

/**
 * Resolve the tenant from the X-Widget-Key header and enforce its origin allow-list.
 * An empty allow-list accepts any origin (convenient for small businesses); setting
 * origins in Settings restricts submissions to those websites.
 */
export async function requireWidgetTenant(req: Request, opts: { requireWidget?: boolean } = {}): Promise<WidgetTenant> {
  const key = req.headers.get("x-widget-key") ?? new URL(req.url).searchParams.get("key") ?? "";
  const tenant = await resolveWidgetTenant(key);
  if (!tenant || !isTenantActive(tenant.status)) throw notFound("Widget");
  if (opts.requireWidget && !tenant.ai.widgetEnabled) throw forbidden("The chat widget is disabled for this business");

  if (tenant.allowedOrigins.length > 0) {
    const self = new URL(env().APP_URL).origin;
    const origin = req.headers.get("origin");
    if (!origin) throw forbidden("Requests must come from an allowed website");
    if (origin === self) {
      // Call from our own widget iframe: it must carry a token proving which website embeds it.
      const t = verifyWidgetToken(req.headers.get("x-widget-token"), key);
      if (!t || !isEmbedAllowed(t.origin, tenant.allowedOrigins, self)) {
        throw forbidden("This website is not allowed to use this widget");
      }
    } else if (!tenant.allowedOrigins.includes(origin)) {
      throw forbidden("This website is not allowed to use this widget");
    }
  }
  return tenant;
}

export function withCors(res: Response, req: Request): Response {
  for (const [k, v] of Object.entries(corsHeaders(req.headers.get("origin")))) res.headers.set(k, v);
  return res;
}

/** Constant-time bearer token check. */
export function bearerMatches(req: Request, expected: string | undefined): boolean {
  if (!expected) return false;
  const h = req.headers.get("authorization") ?? "";
  if (!h.startsWith("Bearer ")) return false;
  const given = Buffer.from(h.slice(7));
  const want = Buffer.from(expected);
  return given.length === want.length && timingSafeEqual(given, want);
}
