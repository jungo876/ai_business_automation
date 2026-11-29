import { beforeEach, describe, expect, it } from "vitest";
import { decide, estimate } from "@/server/ratelimit/algorithm";
import { MemoryStore, type RateLimitStore } from "@/server/ratelimit/stores";
import { checkRateLimit, enforceRateLimits, policies, resetRateLimitState } from "@/server/ratelimit/limiter";
import { AppError } from "@/server/http/errors";

describe("sliding window algorithm", () => {
  it("weights the previous window by the remaining fraction", () => {
    // 25% into the current window: previous counts 75%.
    expect(estimate({ current: 2, previous: 8 }, 1_250, 1_000)).toBeCloseTo(2 + 8 * 0.75);
  });

  it("allows under the limit and reports remaining", () => {
    const d = decide({ current: 3, previous: 0 }, 10, 60_000, 0);
    expect(d.allowed).toBe(true);
    expect(d.remaining).toBe(6);
  });

  it("denies at the limit with a positive Retry-After", () => {
    const d = decide({ current: 10, previous: 0 }, 10, 60_000, 30_000);
    expect(d.allowed).toBe(false);
    expect(d.retryAfterMs).toBeGreaterThan(0);
    expect(d.retryAfterMs).toBeLessThanOrEqual(60_000 * 2);
  });

  it("retry-after when blocked by the previous window waits for it to decay", () => {
    // Previous window full (10), current empty, at the very start of the window.
    const d = decide({ current: 0, previous: 10 }, 10, 60_000, 60_000);
    expect(d.allowed).toBe(false);
    // Needs prev*w <= 9  => w <= 0.9 => 10% (6s) into window.
    expect(d.retryAfterMs).toBeGreaterThanOrEqual(5_900);
    expect(d.retryAfterMs).toBeLessThanOrEqual(6_100);
  });
});

describe("memory store + limiter", () => {
  let store: MemoryStore;
  let now: number;
  const clock = () => now;

  beforeEach(() => {
    resetRateLimitState();
    store = new MemoryStore();
    now = 1_000_000_000_000;
  });

  it("enforces the configured policy limit exactly", async () => {
    const { limit } = policies().public_lead_ip;
    const results: boolean[] = [];
    for (let i = 0; i < limit + 3; i++) {
      results.push((await checkRateLimit("public_lead_ip", "1.2.3.4", { store, now: clock })).allowed);
    }
    expect(results.filter(Boolean)).toHaveLength(limit);
    expect(results.slice(limit).every((r) => !r)).toBe(true);
  });

  it("isolates identifiers (one abusive IP does not block another)", async () => {
    const { limit } = policies().public_lead_ip;
    for (let i = 0; i < limit + 5; i++) await checkRateLimit("public_lead_ip", "6.6.6.6", { store, now: clock });
    const other = await checkRateLimit("public_lead_ip", "7.7.7.7", { store, now: clock });
    expect(other.allowed).toBe(true);
  });

  it("recovers after the window passes", async () => {
    const { limit, windowSec } = policies().public_lead_ip;
    for (let i = 0; i < limit; i++) await checkRateLimit("public_lead_ip", "ip", { store, now: clock });
    expect((await checkRateLimit("public_lead_ip", "ip", { store, now: clock })).allowed).toBe(false);
    now += windowSec * 2 * 1000;
    expect((await checkRateLimit("public_lead_ip", "ip", { store, now: clock })).allowed).toBe(true);
  });

  it("smooths boundary bursts (cannot double the rate across a window edge)", async () => {
    const { limit, windowSec } = policies().public_lead_ip;
    const w = windowSec * 1000;
    now = Math.floor(now / w) * w + w - 1; // last ms of a window
    let allowed = 0;
    for (let i = 0; i < limit; i++) if ((await checkRateLimit("public_lead_ip", "edge", { store, now: clock })).allowed) allowed++;
    now += 2; // just into the next window
    for (let i = 0; i < limit; i++) if ((await checkRateLimit("public_lead_ip", "edge", { store, now: clock })).allowed) allowed++;
    // A fixed window would allow 2x limit here; sliding window allows ~limit.
    expect(allowed).toBeLessThanOrEqual(limit + 1);
  });

  it("enforceRateLimits throws a 429 AppError with Retry-After", async () => {
    const { limit } = policies().auth_login_account;
    for (let i = 0; i < limit; i++) await enforceRateLimits([["auth_login_account", "acct"]], { store, now: clock });
    try {
      await enforceRateLimits([["auth_login_account", "acct"]], { store, now: clock });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(AppError);
      expect((err as AppError).status).toBe(429);
      expect(Number((err as AppError).headers?.["Retry-After"])).toBeGreaterThan(0);
    }
  });

  it("falls back to memory when the store fails (keeps protecting, never throws)", async () => {
    const broken: RateLimitStore = {
      name: "broken",
      hit: async () => {
        throw new Error("redis down");
      },
    };
    const d = await checkRateLimit("public_chat_ip", "x", { store: broken, now: clock });
    expect(d.allowed).toBe(true);
  });
});
