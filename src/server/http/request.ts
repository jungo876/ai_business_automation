import { createHash } from "node:crypto";
import type { z } from "zod";
import { env } from "../config/env";
import { badRequest, payloadTooLarge, validationError } from "./errors";

/** Best-effort client IP. Only trusts proxy headers when TRUST_PROXY_HEADERS=true. */
export function clientIp(req: Request): string {
  if (env().TRUST_PROXY_HEADERS) {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) {
      const first = xff.split(",")[0]?.trim();
      if (first && first.length <= 64) return first;
    }
    const real = req.headers.get("x-real-ip");
    if (real && real.length <= 64) return real.trim();
  }
  return "unknown";
}

/** Salted hash so audit logs can correlate abuse without storing raw IPs (DPDP Act). */
export function hashIp(ip: string): string {
  return createHash("sha256").update(`${env().IP_HASH_SALT}:${ip}`).digest("hex").slice(0, 32);
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF defence for cookie-authenticated, state-changing requests: the Origin (or
 * Referer) must match the app's own origin. Combined with SameSite=Lax cookies this
 * blocks cross-site form posts and fetches.
 */
export function isSameOrigin(req: Request): boolean {
  if (SAFE_METHODS.has(req.method)) return true;
  const allowed = new Set<string>([new URL(env().APP_URL).origin]);
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (host) {
    const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
    allowed.add(`${proto}://${host}`);
  }
  const origin = req.headers.get("origin");
  if (origin) return allowed.has(origin);
  const referer = req.headers.get("referer");
  if (referer) {
    try {
      return allowed.has(new URL(referer).origin);
    } catch {
      return false;
    }
  }
  // Non-browser clients (curl, server-to-server) send neither header. They cannot carry
  // the victim's cookies cross-site, so the request is not a CSRF vector.
  return !req.headers.get("cookie");
}

const DEFAULT_MAX_JSON_BYTES = 256 * 1024;

export async function readJson<S extends z.ZodType>(
  req: Request,
  schema: S,
  maxBytes = DEFAULT_MAX_JSON_BYTES,
): Promise<z.infer<S>> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > maxBytes) throw payloadTooLarge(`Request body exceeds ${maxBytes} bytes`);
  const ct = req.headers.get("content-type") ?? "";
  if (!ct.toLowerCase().includes("application/json")) throw badRequest("Content-Type must be application/json");
  const raw = await req.text();
  if (raw.length > maxBytes) throw payloadTooLarge(`Request body exceeds ${maxBytes} bytes`);
  let data: unknown;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    throw badRequest("Malformed JSON body");
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw validationError(formatIssues(parsed.error));
  return parsed.data;
}

export function readQuery<S extends z.ZodType>(req: Request, schema: S): z.infer<S> {
  const url = new URL(req.url);
  const obj: Record<string, string> = {};
  for (const [k, v] of url.searchParams) obj[k] = v;
  const parsed = schema.safeParse(obj);
  if (!parsed.success) throw validationError(formatIssues(parsed.error));
  return parsed.data;
}

export function formatIssues(error: z.ZodError): Array<{ path: string; message: string }> {
  return error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
}

/** Validate a path param as a UUID (prevents malformed ids from reaching SQL). */
export function uuidParam(value: string | undefined, what = "id"): string {
  if (!value || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) {
    throw badRequest(`Invalid ${what}`);
  }
  return value.toLowerCase();
}
