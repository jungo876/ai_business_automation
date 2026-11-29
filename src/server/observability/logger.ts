import pino from "pino";
import { getContext } from "./context";

/**
 * Structured JSON logger. Every line carries the request/correlation ids from the
 * async context so a single request can be traced across services and jobs.
 *
 * Sensitive fields are redacted by path. Message bodies, prompts and document text
 * must never be logged; log ids and sizes instead.
 */
const REDACT_PATHS = [
  "password",
  "*.password",
  "token",
  "*.token",
  "accessToken",
  "*.accessToken",
  "refreshToken",
  "*.refreshToken",
  "apiKey",
  "*.apiKey",
  "authorization",
  "*.authorization",
  "headers.authorization",
  "headers.cookie",
  "cookie",
  "*.cookie",
  "secret",
  "*.secret",
];

function createLogger() {
  return pino({
    level: process.env.LOG_LEVEL ?? (process.env.NODE_ENV === "test" ? "silent" : "info"),
    base: { env: process.env.APP_ENV ?? process.env.NODE_ENV ?? "development" },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: REDACT_PATHS, censor: "[REDACTED]" },
    formatters: {
      level: (label) => ({ level: label }),
    },
    mixin() {
      // Read lazily: the worker sets SERVICE_NAME after modules are imported.
      const service = process.env.SERVICE_NAME ?? "web";
      const ctx = getContext();
      if (!ctx) return { service };
      return {
        service,
        requestId: ctx.requestId,
        correlationId: ctx.correlationId,
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        jobId: ctx.jobId,
      };
    },
  });
}

const globalForLogger = globalThis as unknown as { __appLogger?: pino.Logger };

export const logger: pino.Logger = globalForLogger.__appLogger ?? createLogger();
if (!globalForLogger.__appLogger) globalForLogger.__appLogger = logger;

/** Serialize an unknown error safely for logs (no huge payloads, no secrets). */
export function errorInfo(err: unknown): Record<string, unknown> {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message.slice(0, 1000),
      code: (err as { code?: unknown }).code,
      stack: process.env.NODE_ENV === "production" ? undefined : err.stack,
    };
  }
  return { message: String(err).slice(0, 1000) };
}
