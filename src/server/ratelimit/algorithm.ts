/**
 * Sliding-window-counter rate limiting (ADR-006).
 *
 * Keeps two fixed-window counters (current and previous) per key and estimates the
 * number of requests in the trailing window as:
 *
 *     estimate = previous * (1 - elapsedFractionOfCurrentWindow) + current
 *
 * This is O(1) memory per key, smooths the burst-at-boundary problem of fixed windows,
 * and maps to a single atomic Redis Lua script. Error vs. a true sliding log is small
 * and always errs on the side of the configured limit for evenly spread traffic.
 */
export interface WindowCounts {
  current: number;
  previous: number;
}

export interface Decision {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Milliseconds until the request would be allowed (0 when allowed). */
  retryAfterMs: number;
  /** Epoch ms when the current window ends. */
  resetAtMs: number;
}

export function windowIndex(nowMs: number, windowMs: number): number {
  return Math.floor(nowMs / windowMs);
}

export function estimate(counts: WindowCounts, nowMs: number, windowMs: number): number {
  const elapsed = nowMs - windowIndex(nowMs, windowMs) * windowMs;
  const weight = (windowMs - elapsed) / windowMs;
  return counts.previous * weight + counts.current;
}

/**
 * Decide using counts observed *before* this request. `cost` is the weight of the
 * request (usually 1).
 */
export function decide(
  counts: WindowCounts,
  limit: number,
  windowMs: number,
  nowMs: number,
  cost = 1,
): Decision {
  const start = windowIndex(nowMs, windowMs) * windowMs;
  const elapsed = nowMs - start;
  const resetAtMs = start + windowMs;
  const est = estimate(counts, nowMs, windowMs);

  if (est + cost <= limit) {
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, Math.floor(limit - est - cost)),
      retryAfterMs: 0,
      resetAtMs,
    };
  }

  let retryAfterMs: number;
  if (counts.current + cost > limit) {
    // Even with the previous window fully decayed we are over: wait for the next window,
    // where the current count becomes "previous" and starts decaying.
    const nextPrevWeightNeeded = counts.current > 0 ? (limit - cost) / counts.current : 1;
    const extra = Math.max(0, (1 - Math.max(0, Math.min(1, nextPrevWeightNeeded))) * windowMs);
    retryAfterMs = windowMs - elapsed + extra;
  } else {
    // Wait until the previous window's weight has decayed enough.
    const weightNeeded = (limit - counts.current - cost) / counts.previous;
    const elapsedNeeded = (1 - weightNeeded) * windowMs;
    retryAfterMs = Math.max(1, elapsedNeeded - elapsed);
  }

  return { allowed: false, limit, remaining: 0, retryAfterMs: Math.ceil(retryAfterMs), resetAtMs };
}
