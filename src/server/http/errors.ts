/**
 * Application error hierarchy. Services throw these; the route wrapper maps them to
 * HTTP responses with a stable JSON error envelope:
 *
 *   { "error": { "code": "not_found", "message": "...", "requestId": "...", "details"?: ... } }
 */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
    public readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new AppError(400, "bad_request", message, details);
export const validationError = (details: unknown) =>
  new AppError(422, "validation_failed", "The request contains invalid fields", details);
export const unauthorized = (message = "Authentication required") =>
  new AppError(401, "unauthorized", message);
export const forbidden = (message = "You do not have permission to do this") =>
  new AppError(403, "forbidden", message);
export const notFound = (what = "Resource") => new AppError(404, "not_found", `${what} not found`);
export const conflict = (message: string) => new AppError(409, "conflict", message);
export const payloadTooLarge = (message: string) => new AppError(413, "payload_too_large", message);
export const quotaExceeded = (message: string) => new AppError(402, "quota_exceeded", message);
export const tooManyRequests = (retryAfterSec: number, message = "Too many requests. Please slow down.") =>
  new AppError(429, "rate_limited", message, { retryAfterSec }, { "Retry-After": String(retryAfterSec) });
export const serviceUnavailable = (message = "Service temporarily unavailable") =>
  new AppError(503, "unavailable", message);

interface PgLikeError {
  code?: string;
  message?: string;
  constraint_name?: string;
  name?: string;
}

/** Translate Postgres errors raised by constraints / our SQL functions into AppErrors. */
export function fromDatabaseError(err: unknown): AppError | undefined {
  const e = err as PgLikeError;
  if (!e || typeof e.code !== "string" || e.name !== "PostgresError") return undefined;
  switch (e.code) {
    case "42501": // insufficient_privilege (RLS / explicit checks)
      return forbidden(e.message?.includes("row-level security") ? undefined : e.message);
    case "P0002":
      return new AppError(404, "not_found", e.message ?? "Not found");
    case "P0001":
      return conflict(e.message ?? "Request conflicts with current state");
    case "23505":
      return conflict("A record with these details already exists");
    case "23503":
      return badRequest("Referenced record does not exist");
    case "23514":
    case "22P02":
    case "22023":
    case "22001":
      return badRequest("Invalid value supplied");
    case "57014":
      return serviceUnavailable("The database took too long to respond");
    case "40001":
    case "40P01":
      return new AppError(503, "retry", "Temporary conflict, please retry", undefined, { "Retry-After": "1" });
    default:
      return undefined;
  }
}
