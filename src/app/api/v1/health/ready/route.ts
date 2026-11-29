import { sql } from "@/server/db/client";
import { pingRedis } from "@/server/cache/redis";
import { env } from "@/server/config/env";

/**
 * Readiness: can this instance serve traffic? Checks the database (required) and Redis
 * (required in production when rate limiting is enabled). Returns 503 when not ready
 * so load balancers stop routing to it. Response contains no secrets.
 */
export async function GET() {
  const started = performance.now();
  const checks: Record<string, { status: string; latencyMs?: number }> = {};

  try {
    const t = performance.now();
    await Promise.race([
      sql()`select 1`,
      new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 2000)),
    ]);
    checks.database = { status: "ok", latencyMs: Math.round(performance.now() - t) };
  } catch {
    checks.database = { status: "down" };
  }

  const t = performance.now();
  const redis = await pingRedis(1000);
  checks.redis = { status: redis, latencyMs: Math.round(performance.now() - t) };

  const e = env();
  const redisRequired = (e.APP_ENV === "production" || e.APP_ENV === "staging") && e.RATE_LIMIT_ENABLED;
  const ready = checks.database.status === "ok" && (!redisRequired || redis === "ok");

  return Response.json(
    { status: ready ? "ready" : "not_ready", checks, durationMs: Math.round(performance.now() - started) },
    { status: ready ? 200 : 503, headers: { "cache-control": "no-store", "x-request-id": crypto.randomUUID() } },
  );
}
