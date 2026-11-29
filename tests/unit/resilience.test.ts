import { describe, expect, it, vi } from "vitest";
import {
  CircuitBreaker,
  CircuitOpenError,
  TimeoutError,
  UpstreamError,
  backoffDelay,
  defaultIsRetryable,
  retry,
  withTimeout,
} from "@/server/resilience";

describe("backoffDelay (full jitter)", () => {
  it("stays within [0, min(cap, base*2^attempt)]", () => {
    for (let a = 0; a < 10; a++) {
      for (const r of [0, 0.5, 0.999]) {
        const d = backoffDelay(a, 100, 2000, () => r);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(Math.min(2000, 100 * 2 ** a));
      }
    }
  });
});

describe("retry", () => {
  const noSleep = async () => {};

  it("retries transient failures then succeeds", async () => {
    const fn = vi
      .fn<(attempt: number) => Promise<string>>()
      .mockRejectedValueOnce(new UpstreamError("503", 503, true))
      .mockRejectedValueOnce(new TimeoutError(10))
      .mockResolvedValue("ok");
    await expect(retry(fn, { retries: 3, sleepFn: noSleep })).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("does not retry permanent failures (e.g. 400/401)", async () => {
    const fn = vi.fn(async () => {
      throw new UpstreamError("bad request", 400, false);
    });
    await expect(retry(fn, { retries: 5, sleepFn: noSleep })).rejects.toThrow("bad request");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("gives up after the configured number of retries", async () => {
    const fn = vi.fn(async () => {
      throw new UpstreamError("down", 502, true);
    });
    await expect(retry(fn, { retries: 2, sleepFn: noSleep })).rejects.toThrow("down");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("honours Retry-After from the upstream", async () => {
    const sleeps: number[] = [];
    const fn = vi
      .fn<(attempt: number) => Promise<string>>()
      .mockRejectedValueOnce(new UpstreamError("429", 429, true, 4000))
      .mockResolvedValue("ok");
    await retry(fn, { retries: 1, random: () => 0, sleepFn: async (ms) => void sleeps.push(ms) });
    expect(sleeps[0]).toBe(4000);
  });

  it("classifies errors", () => {
    expect(defaultIsRetryable(new CircuitOpenError("x"))).toBe(false);
    expect(defaultIsRetryable(new UpstreamError("x", 429, true))).toBe(true);
    expect(defaultIsRetryable(Object.assign(new Error("x"), { code: "ECONNRESET" }))).toBe(true);
    expect(defaultIsRetryable(new Error("logic bug"))).toBe(false);
  });
});

describe("withTimeout", () => {
  it("rejects with TimeoutError and aborts the signal", async () => {
    let aborted = false;
    await expect(
      withTimeout(20, "slow", (signal) => {
        signal.addEventListener("abort", () => (aborted = true));
        return new Promise((_, rej) => signal.addEventListener("abort", () => rej(signal.reason)));
      }),
    ).rejects.toBeInstanceOf(TimeoutError);
    expect(aborted).toBe(true);
  });
});

describe("CircuitBreaker", () => {
  it("opens after N consecutive failures, fails fast, then half-opens after cooldown", async () => {
    let now = 0;
    const states: string[] = [];
    const cb = new CircuitBreaker("test", { failureThreshold: 3, cooldownMs: 1000, now: () => now, onStateChange: (s) => states.push(s) });
    const fail = () => cb.exec(async () => Promise.reject(new UpstreamError("5xx", 503, true)));
    for (let i = 0; i < 3; i++) await expect(fail()).rejects.toThrow();
    expect(cb.getState()).toBe("open");

    const spy = vi.fn(async () => "never");
    await expect(cb.exec(spy)).rejects.toBeInstanceOf(CircuitOpenError);
    expect(spy).not.toHaveBeenCalled();

    now = 1500;
    expect(cb.getState()).toBe("half_open");
    await expect(cb.exec(async () => "ok")).resolves.toBe("ok");
    expect(cb.getState()).toBe("closed");
    expect(states).toEqual(["open", "half_open", "closed"]);
  });

  it("re-opens if the half-open trial fails", async () => {
    let now = 0;
    const cb = new CircuitBreaker("t2", { failureThreshold: 1, cooldownMs: 100, now: () => now });
    await expect(cb.exec(async () => Promise.reject(new UpstreamError("x", 500, true)))).rejects.toThrow();
    now = 200;
    await expect(cb.exec(async () => Promise.reject(new UpstreamError("x", 500, true)))).rejects.toThrow();
    expect(cb.getState()).toBe("open");
  });

  it("ignores client errors (4xx) when counting provider health", async () => {
    const cb = new CircuitBreaker("t3", { failureThreshold: 2 });
    for (let i = 0; i < 5; i++) {
      await expect(cb.exec(async () => Promise.reject(new UpstreamError("bad", 400, false)))).rejects.toThrow();
    }
    expect(cb.getState()).toBe("closed");
  });
});
