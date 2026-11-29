import { logger, errorInfo } from "./logger";
import { getContext } from "./context";

/**
 * Error reporting / alerting integration point.
 *
 * - Always logs at error level (log aggregation is the primary signal).
 * - If ALERT_WEBHOOK_URL is configured (Slack/Discord/Google Chat incoming webhook or
 *   any endpoint accepting JSON `{ text }`), sends a throttled alert.
 * - To use Sentry or another tracker, implement `ErrorSink` and register it with
 *   `registerErrorSink` from instrumentation.ts.
 */
export interface ErrorSink {
  capture(err: unknown, context: Record<string, unknown>): void | Promise<void>;
}

const sinks: ErrorSink[] = [];
const lastSent = new Map<string, number>();
const THROTTLE_MS = 5 * 60 * 1000;

export function registerErrorSink(sink: ErrorSink): void {
  sinks.push(sink);
}

export function reportError(err: unknown, context: Record<string, unknown> = {}): void {
  const ctx = getContext();
  const payload = { ...context, requestId: ctx?.requestId, route: ctx?.route };
  logger.error({ err: errorInfo(err), ...payload }, "unhandled_error");

  for (const sink of sinks) {
    try {
      void sink.capture(err, payload);
    } catch {
      /* never let reporting break the request */
    }
  }

  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  const key = `${context.kind ?? "error"}:${err instanceof Error ? err.message.slice(0, 80) : String(err).slice(0, 80)}`;
  const now = Date.now();
  if ((lastSent.get(key) ?? 0) + THROTTLE_MS > now) return;
  lastSent.set(key, now);

  const text = `[${process.env.APP_ENV ?? "dev"}] ${String(context.kind ?? "error")}: ${
    err instanceof Error ? err.message : String(err)
  } (request ${ctx?.requestId ?? "n/a"})`.slice(0, 1500);
  void fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, content: text }),
    signal: AbortSignal.timeout(3000),
  }).catch((e) => logger.warn({ err: errorInfo(e) }, "alert_webhook_failed"));
}
