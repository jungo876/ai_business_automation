import { decide, type Decision } from "./algorithm";
import { MemoryStore, RedisStore, type RateLimitStore } from "./stores";
import { getRedis } from "../cache/redis";
import { env } from "../config/env";
import { logger, errorInfo } from "../observability/logger";
import { metrics } from "../observability/metrics";
import { tooManyRequests } from "../http/errors";

export interface Policy {
  limit: number;
  windowSec: number;
}

/**
 * Default limits per policy. Override any of them with RATE_LIMIT_OVERRIDES, e.g.
 *   RATE_LIMIT_OVERRIDES='{"public_chat_ip":{"limit":10,"windowSec":60}}'
 */
export const DEFAULT_POLICIES = {
  // Authentication (brute-force protection; Supabase Auth has its own limits too)
  auth_login_ip: { limit: 20, windowSec: 15 * 60 },
  auth_login_account: { limit: 5, windowSec: 15 * 60 },
  auth_register_ip: { limit: 5, windowSec: 60 * 60 },
  auth_reset_ip: { limit: 5, windowSec: 60 * 60 },
  // Public, unauthenticated endpoints (keyed by IP and by tenant)
  public_lead_ip: { limit: 10, windowSec: 60 },
  public_lead_tenant: { limit: 300, windowSec: 60 * 60 },
  public_chat_ip: { limit: 20, windowSec: 60 },
  public_chat_tenant: { limit: 600, windowSec: 60 * 60 },
  public_enquiry_ip: { limit: 5, windowSec: 60 * 60 },
  public_widget_config_ip: { limit: 120, windowSec: 60 },
  webhook_ip: { limit: 600, windowSec: 60 },
  // Authenticated API
  api_user: { limit: 300, windowSec: 60 },
  ai_chat_user: { limit: 30, windowSec: 60 },
  // Limit comes from AI_USER_DAILY_MESSAGE_LIMIT (see policies()).
  ai_user_daily: { limit: 200, windowSec: 24 * 60 * 60 },
  upload_user: { limit: 30, windowSec: 60 * 60 },
  invite_user: { limit: 20, windowSec: 60 * 60 },
  admin_user: { limit: 120, windowSec: 60 },
} satisfies Record<string, Policy>;

export type PolicyName = keyof typeof DEFAULT_POLICIES;

let policiesCache: Record<PolicyName, Policy> | undefined;

export function policies(): Record<PolicyName, Policy> {
  if (policiesCache) return policiesCache;
  const merged: Record<string, Policy> = {
    ...DEFAULT_POLICIES,
    ai_user_daily: { limit: env().AI_USER_DAILY_MESSAGE_LIMIT, windowSec: 24 * 60 * 60 },
  };
  const raw = env().RATE_LIMIT_OVERRIDES;
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Record<string, Partial<Policy>>;
      for (const [name, p] of Object.entries(parsed)) {
        if (!(name in merged)) continue;
        const limit = Number(p.limit ?? merged[name].limit);
        const windowSec = Number(p.windowSec ?? merged[name].windowSec);
        if (Number.isFinite(limit) && limit > 0 && Number.isFinite(windowSec) && windowSec > 0) {
          merged[name] = { limit, windowSec };
        }
      }
    } catch (err) {
      logger.error({ err: errorInfo(err) }, "invalid_RATE_LIMIT_OVERRIDES_ignored");
    }
  }
  policiesCache = merged as Record<PolicyName, Policy>;
  return policiesCache;
}

const g = globalThis as unknown as { __rlMemory?: MemoryStore; __rlLastWarn?: number };
const memoryStore = (g.__rlMemory ??= new MemoryStore());

function primaryStore(): RateLimitStore {
  const redis = getRedis();
  return redis ? new RedisStore(redis) : memoryStore;
}

export interface RateLimiterDeps {
  store?: RateLimitStore;
  now?: () => number;
}

/**
 * Check (and consume) a rate limit. Never throws for store failures: if Redis is down we
 * degrade to the per-instance memory store and emit a metric + warning, so protection
 * continues (less precisely) rather than failing open or taking the site down.
 */
export async function checkRateLimit(
  policyName: PolicyName,
  identifier: string,
  opts: RateLimiterDeps & { cost?: number } = {},
): Promise<Decision> {
  const policy = policies()[policyName];
  const windowMs = policy.windowSec * 1000;
  const now = (opts.now ?? Date.now)();
  const cost = opts.cost ?? 1;
  const key = `${policyName}:${identifier}`;

  if (!env().RATE_LIMIT_ENABLED) {
    return { allowed: true, limit: policy.limit, remaining: policy.limit, retryAfterMs: 0, resetAtMs: now + windowMs };
  }

  let store = opts.store ?? primaryStore();
  let result;
  try {
    result = await store.hit(key, policy.limit, windowMs, now, cost);
  } catch (err) {
    metrics.rateLimitStoreErrors.inc({ store: store.name });
    const last = g.__rlLastWarn ?? 0;
    if (Date.now() - last > 60_000) {
      g.__rlLastWarn = Date.now();
      logger.warn({ err: errorInfo(err), store: store.name }, "rate_limit_store_failed_falling_back_to_memory");
    }
    store = memoryStore;
    result = await store.hit(key, policy.limit, windowMs, now, cost);
  }

  const decision = decide(result.counts, policy.limit, windowMs, now, cost);
  // The store is authoritative about whether the increment happened.
  if (decision.allowed !== result.applied) {
    decision.allowed = result.applied;
    if (!result.applied) decision.retryAfterMs = Math.max(decision.retryAfterMs, 1000);
  }
  if (!decision.allowed) metrics.rateLimited.inc({ policy: policyName });
  return decision;
}

/** Throws a 429 AppError (with Retry-After) when any of the given limits is exceeded. */
export async function enforceRateLimits(
  checks: Array<[PolicyName, string]>,
  opts: RateLimiterDeps = {},
): Promise<Decision[]> {
  const decisions: Decision[] = [];
  for (const [policyName, id] of checks) {
    const d = await checkRateLimit(policyName, id, opts);
    decisions.push(d);
    if (!d.allowed) {
      logger.info({ policy: policyName }, "rate_limited");
      throw tooManyRequests(Math.max(1, Math.ceil(d.retryAfterMs / 1000)));
    }
  }
  return decisions;
}

export function rateLimitHeaders(d: Decision): Record<string, string> {
  return {
    "RateLimit-Limit": String(d.limit),
    "RateLimit-Remaining": String(d.remaining),
    "RateLimit-Reset": String(Math.max(0, Math.ceil((d.resetAtMs - Date.now()) / 1000))),
  };
}

/** For tests. */
export function resetRateLimitState() {
  memoryStore.clear();
  policiesCache = undefined;
}
