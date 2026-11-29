/**
 * Resilience primitives for calls to external services (LLMs, email, WhatsApp, storage).
 *
 * Rule: only retry operations that are idempotent or protected by an idempotency key.
 * Callers pass `isRetryable` to distinguish transient failures (timeouts, 429, 5xx)
 * from permanent ones (400, 401, validation) which must not be retried.
 */

export class TimeoutError extends Error {
  constructor(ms: number, what = "operation") {
    super(`${what} timed out after ${ms}ms`);
    this.name = "TimeoutError";
  }
}

export class CircuitOpenError extends Error {
  constructor(public readonly breaker: string) {
    super(`Circuit '${breaker}' is open; skipping call`);
    this.name = "CircuitOpenError";
  }
}

/** Error carrying an HTTP status from an upstream provider. */
export class UpstreamError extends Error {
  constructor(
    message: string,
    public readonly status: number | undefined,
    public readonly retryable: boolean,
    public readonly retryAfterMs?: number,
  ) {
    super(message);
    this.name = "UpstreamError";
  }
}

export function isTransientStatus(status: number | undefined): boolean {
  return status === undefined || status === 408 || status === 409 || status === 425 || status === 429 || status >= 500;
}

/**
 * Exponential backoff with "full jitter" (AWS architecture blog): a random delay in
 * [0, min(cap, base * 2^attempt)]. Spreads retries from many clients so they don't
 * synchronise into thundering herds.
 */
export function backoffDelay(attempt: number, baseMs = 250, capMs = 10_000, random = Math.random): number {
  const exp = Math.min(capMs, baseMs * 2 ** Math.max(0, attempt));
  return Math.floor(random() * exp);
}

export const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const t = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(t);
        reject(signal.reason);
      },
      { once: true },
    );
  });

export interface RetryOptions {
  retries: number;
  baseMs?: number;
  capMs?: number;
  isRetryable?: (err: unknown) => boolean;
  onRetry?: (err: unknown, attempt: number, delayMs: number) => void;
  random?: () => number;
  sleepFn?: (ms: number) => Promise<void>;
}

export function defaultIsRetryable(err: unknown): boolean {
  if (err instanceof CircuitOpenError) return false;
  if (err instanceof TimeoutError) return true;
  if (err instanceof UpstreamError) return err.retryable;
  const e = err as { name?: string; code?: string };
  // Network-level failures from fetch/undici
  if (e?.name === "AbortError" || e?.name === "TypeError") return true;
  if (typeof e?.code === "string" && /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|UND_ERR/.test(e.code)) return true;
  return false;
}

export async function retry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  const isRetryable = opts.isRetryable ?? defaultIsRetryable;
  const doSleep = opts.sleepFn ?? ((ms: number) => sleep(ms));
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt);
    } catch (err) {
      if (attempt >= opts.retries || !isRetryable(err)) throw err;
      let delay = backoffDelay(attempt, opts.baseMs, opts.capMs, opts.random);
      if (err instanceof UpstreamError && err.retryAfterMs) delay = Math.max(delay, Math.min(err.retryAfterMs, 30_000));
      opts.onRetry?.(err, attempt + 1, delay);
      await doSleep(delay);
      attempt++;
    }
  }
}

/** Run `fn` with an AbortSignal that fires after `ms`. */
export async function withTimeout<T>(ms: number, what: string, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new TimeoutError(ms, what)), ms);
  try {
    return await fn(controller.signal);
  } catch (err) {
    if (controller.signal.aborted) throw new TimeoutError(ms, what);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export type CircuitState = "closed" | "open" | "half_open";

export interface CircuitBreakerOptions {
  /** Consecutive failures that open the circuit. */
  failureThreshold?: number;
  /** How long the circuit stays open before allowing a trial call. */
  cooldownMs?: number;
  now?: () => number;
  onStateChange?: (state: CircuitState) => void;
}

/**
 * Per-process circuit breaker. After `failureThreshold` consecutive failures the
 * circuit opens and calls fail fast with CircuitOpenError for `cooldownMs`; then a
 * single trial call is allowed (half-open). Success closes it, failure re-opens it.
 */
export class CircuitBreaker {
  private state: CircuitState = "closed";
  private failures = 0;
  private openedAt = 0;
  private trialInFlight = false;
  private readonly threshold: number;
  private readonly cooldownMs: number;
  private readonly now: () => number;

  constructor(
    public readonly name: string,
    private readonly opts: CircuitBreakerOptions = {},
  ) {
    this.threshold = opts.failureThreshold ?? 5;
    this.cooldownMs = opts.cooldownMs ?? 30_000;
    this.now = opts.now ?? Date.now;
  }

  getState(): CircuitState {
    if (this.state === "open" && this.now() - this.openedAt >= this.cooldownMs) {
      this.transition("half_open");
    }
    return this.state;
  }

  async exec<T>(fn: () => Promise<T>): Promise<T> {
    const state = this.getState();
    if (state === "open") throw new CircuitOpenError(this.name);
    if (state === "half_open") {
      if (this.trialInFlight) throw new CircuitOpenError(this.name);
      this.trialInFlight = true;
    }
    try {
      const result = await fn();
      this.onSuccess();
      return result;
    } catch (err) {
      this.onFailure(err);
      throw err;
    } finally {
      if (state === "half_open") this.trialInFlight = false;
    }
  }

  private onSuccess() {
    this.failures = 0;
    if (this.state !== "closed") this.transition("closed");
  }

  private onFailure(err: unknown) {
    // Client errors (4xx except 408/429) say nothing about provider health.
    if (err instanceof UpstreamError && !err.retryable) return;
    this.failures++;
    if (this.state === "half_open" || this.failures >= this.threshold) {
      this.openedAt = this.now();
      this.transition("open");
    }
  }

  private transition(next: CircuitState) {
    this.state = next;
    this.opts.onStateChange?.(next);
  }
}
