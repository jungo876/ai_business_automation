import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env";

/**
 * Widget embed tokens.
 *
 * The chat iframe is served from the app's own origin, so its API calls carry
 * `Origin: APP_URL` regardless of which website embedded it. To make a tenant's
 * "allowed websites" list meaningful, the server-rendered widget page checks the
 * embedding page (Referer of the iframe request) and issues a short-lived token bound
 * to (widget key, embedding origin). Public API calls from the iframe must present it.
 *
 * Limitation (documented in SECURITY.md): a non-browser client can forge a Referer and
 * obtain a token. The allow-list stops other websites from embedding the widget in real
 * browsers; per-IP/per-tenant rate limits and plan quotas cap scripted abuse.
 */
const TTL_SECONDS = 2 * 60 * 60;

function secret(): string {
  const e = env();
  return e.WIDGET_TOKEN_SECRET ?? createHmac("sha256", e.SUPABASE_SERVICE_ROLE_KEY).update("widget-token-v1").digest("hex");
}

function sign(data: string): string {
  return createHmac("sha256", secret()).update(data).digest("base64url");
}

export function issueWidgetToken(widgetKey: string, embedOrigin: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const body = Buffer.from(JSON.stringify({ k: widgetKey, o: embedOrigin, e: nowSec + TTL_SECONDS })).toString("base64url");
  return `${body}.${sign(body)}`;
}

export function verifyWidgetToken(
  token: string | null | undefined,
  widgetKey: string,
  nowSec = Math.floor(Date.now() / 1000),
): { origin: string } | null {
  if (!token || token.length > 1000) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const expected = Buffer.from(sign(body));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as { k?: string; o?: string; e?: number };
    if (p.k !== widgetKey || typeof p.o !== "string" || typeof p.e !== "number" || p.e < nowSec) return null;
    return { origin: p.o };
  } catch {
    return null;
  }
}

/** Decide whether an embedding origin may use this tenant's widget. */
export function isEmbedAllowed(embedOrigin: string | null, allowedOrigins: string[], appOrigin: string): boolean {
  if (allowedOrigins.length === 0) return true;
  if (!embedOrigin) return false;
  return embedOrigin === appOrigin || allowedOrigins.includes(embedOrigin);
}
