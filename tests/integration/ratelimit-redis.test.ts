import { afterAll, beforeAll, describe, expect, it } from "vitest";
import Redis from "ioredis";
import { RedisStore } from "@/server/ratelimit/stores";
import { checkRateLimit, policies, resetRateLimitState } from "@/server/ratelimit/limiter";

const REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";

async function redisUp(): Promise<boolean> {
  const r = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 0, connectTimeout: 1000 });
  try {
    await r.connect();
    return (await r.ping()) === "PONG";
  } catch {
    return false;
  } finally {
    r.disconnect();
  }
}
const up = await redisUp();

/**
 * Distributed rate limiting: two independent Redis connections stand in for two
 * application instances behind a load balancer. The combined allowance must equal the
 * policy limit (not limit x instances), including under concurrent bursts.
 */
describe.skipIf(!up)("Redis-backed sliding window across instances", () => {
  let instanceA: Redis;
  let instanceB: Redis;
  const prefix = `rltest:${Date.now()}`;

  beforeAll(() => {
    resetRateLimitState();
    instanceA = new Redis(REDIS_URL);
    instanceB = new Redis(REDIS_URL);
  });
  afterAll(async () => {
    const keys = await instanceA.keys(`${prefix}*`);
    if (keys.length) await instanceA.del(...keys);
    instanceA.disconnect();
    instanceB.disconnect();
  });

  it("shares one budget between instances", async () => {
    const storeA = new RedisStore(instanceA, prefix);
    const storeB = new RedisStore(instanceB, prefix);
    const { limit } = policies().public_chat_ip;
    let allowed = 0;
    for (let i = 0; i < limit * 2; i++) {
      const store = i % 2 === 0 ? storeA : storeB;
      if ((await checkRateLimit("public_chat_ip", "203.0.113.9", { store })).allowed) allowed++;
    }
    expect(allowed).toBe(limit);
  });

  it("is atomic under a concurrent burst (no over-admission)", async () => {
    const storeA = new RedisStore(instanceA, prefix);
    const storeB = new RedisStore(instanceB, prefix);
    const { limit } = policies().public_lead_ip;
    const results = await Promise.all(
      Array.from({ length: limit * 5 }, (_, i) =>
        checkRateLimit("public_lead_ip", "198.51.100.7", { store: i % 2 ? storeA : storeB }),
      ),
    );
    expect(results.filter((r) => r.allowed)).toHaveLength(limit);
    const denied = results.filter((r) => !r.allowed);
    expect(denied.every((d) => d.retryAfterMs > 0)).toBe(true);
  });

  it("keys expire (no unbounded memory growth)", async () => {
    const store = new RedisStore(instanceA, prefix);
    await checkRateLimit("api_user", "ttl-check", { store });
    const keys = await instanceA.keys(`${prefix}:{api_user:ttl-check}*`);
    expect(keys.length).toBeGreaterThan(0);
    const ttl = await instanceA.pttl(keys[0]);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(policies().api_user.windowSec * 2 * 1000);
  });
});
