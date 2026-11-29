import type Redis from "ioredis";
import { redisReady } from "../cache/redis";
import { windowIndex, type WindowCounts } from "./algorithm";

/**
 * A store atomically checks the sliding-window estimate and, if allowed, increments the
 * current window. Returns the counts observed *before* the increment and whether it
 * was applied.
 */
export interface RateLimitStore {
  readonly name: string;
  hit(
    key: string,
    limit: number,
    windowMs: number,
    nowMs: number,
    cost: number,
  ): Promise<{ counts: WindowCounts; applied: boolean }>;
}

/** Single-process store. Used in development/tests and as a degraded fallback. */
export class MemoryStore implements RateLimitStore {
  readonly name = "memory";
  private buckets = new Map<string, { count: number; expiresAt: number }>();
  private lastSweep = 0;

  async hit(key: string, limit: number, windowMs: number, nowMs: number, cost: number) {
    this.sweep(nowMs);
    const w = windowIndex(nowMs, windowMs);
    const curKey = `${key}:${w}`;
    const prevKey = `${key}:${w - 1}`;
    const current = this.read(curKey, nowMs);
    const previous = this.read(prevKey, nowMs);
    const elapsed = nowMs - w * windowMs;
    const est = previous * ((windowMs - elapsed) / windowMs) + current;
    const applied = est + cost <= limit;
    if (applied) {
      this.buckets.set(curKey, { count: current + cost, expiresAt: (w + 2) * windowMs });
    }
    return { counts: { current, previous }, applied };
  }

  private read(k: string, nowMs: number): number {
    const b = this.buckets.get(k);
    if (!b) return 0;
    if (b.expiresAt <= nowMs) {
      this.buckets.delete(k);
      return 0;
    }
    return b.count;
  }

  private sweep(nowMs: number) {
    if (nowMs - this.lastSweep < 60_000) return;
    this.lastSweep = nowMs;
    for (const [k, v] of this.buckets) if (v.expiresAt <= nowMs) this.buckets.delete(k);
  }

  /** Test helper. */
  clear() {
    this.buckets.clear();
  }
}

/**
 * Lua script executed atomically by Redis: read both windows, compute the estimate and
 * increment only when allowed. KEYS[1]=current window, KEYS[2]=previous window.
 * Keys share a hash tag so the script is Redis-Cluster safe.
 */
const SLIDING_WINDOW_LUA = `
local current = tonumber(redis.call('GET', KEYS[1]) or '0')
local previous = tonumber(redis.call('GET', KEYS[2]) or '0')
local limit = tonumber(ARGV[1])
local windowMs = tonumber(ARGV[2])
local elapsed = tonumber(ARGV[3])
local cost = tonumber(ARGV[4])
local est = previous * ((windowMs - elapsed) / windowMs) + current
if est + cost > limit then
  return {current, previous, 0}
end
redis.call('INCRBY', KEYS[1], cost)
redis.call('PEXPIRE', KEYS[1], windowMs * 2)
return {current, previous, 1}
`;

export class RedisStore implements RateLimitStore {
  readonly name = "redis";
  constructor(
    private readonly redis: Redis,
    private readonly prefix = "rl",
  ) {}

  async hit(key: string, limit: number, windowMs: number, nowMs: number, cost: number) {
    if (!(await redisReady(this.redis, 500))) throw new Error("Redis not ready");
    const w = windowIndex(nowMs, windowMs);
    const tag = `${this.prefix}:{${key}}`;
    const elapsed = nowMs - w * windowMs;
    const res = (await this.redis.eval(
      SLIDING_WINDOW_LUA,
      2,
      `${tag}:${w}`,
      `${tag}:${w - 1}`,
      String(limit),
      String(windowMs),
      String(elapsed),
      String(cost),
    )) as [number, number, number];
    return {
      counts: { current: Number(res[0]), previous: Number(res[1]) },
      applied: Number(res[2]) === 1,
    };
  }
}
