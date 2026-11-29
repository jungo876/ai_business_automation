import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { ZodError } from "zod";
import { AppError, forbidden, fromDatabaseError } from "./errors";
import { clientIp, formatIssues, hashIp, isSameOrigin } from "./request";
import { corsHeaders } from "./public";
import { runWithContext, sanitizeRequestId, type RequestContext } from "../observability/context";
import { logger } from "../observability/logger";
import { metrics } from "../observability/metrics";
import { reportError } from "../observability/alerts";
import { enforceRateLimits, type PolicyName } from "../ratelimit/limiter";
import {
  requirePlatformAdmin,
  requireTenantContext,
  requireUser,
  type AuthUser,
  type TenantContext,
} from "../auth/session";
import type { TenantRole } from "@/lib/types";

type AuthMode = "none" | "user" | "tenant" | "platform_admin";

interface BaseCtx<P> {
  req: NextRequest;
  params: P;
  requestId: string;
  ip: string;
  ipHash: string;
}

export type HandlerCtx<P, A extends AuthMode> = BaseCtx<P> &
  (A extends "tenant"
    ? { auth: TenantContext; user: AuthUser }
    : A extends "user" | "platform_admin"
      ? { user: AuthUser }
      : object);

interface RouteOptions<P, A extends AuthMode> {
  /** Stable, low-cardinality name for metrics/logs, e.g. "leads.list". */
  name: string;
  auth: A;
  /** Required tenant roles (auth: "tenant" only). */
  roles?: TenantRole[];
  /** Rate limits to enforce, evaluated after authentication. */
  rateLimit?: (ctx: HandlerCtx<P, A>) => Array<[PolicyName, string]>;
  /** Enforce same-origin for unsafe methods. Default: true unless auth is "none". */
  csrf?: boolean;
  /** Add permissive CORS headers to every response, including errors (public endpoints). */
  cors?: boolean;
}

type Handler<P, A extends AuthMode> = (ctx: HandlerCtx<P, A>) => Promise<Response | unknown>;

function errorResponse(err: AppError, requestId: string): NextResponse {
  return NextResponse.json(
    { error: { code: err.code, message: err.message, requestId, details: err.details } },
    { status: err.status, headers: err.headers },
  );
}

/**
 * Wrap a Next.js route handler with the cross-cutting concerns every API endpoint
 * needs. Keeps individual handlers focused on validation + calling a service.
 */
export function route<P = Record<string, string>, A extends AuthMode = AuthMode>(
  opts: RouteOptions<P, A>,
  handler: Handler<P, A>,
) {
  return async (req: NextRequest, segment: { params: Promise<P> }): Promise<Response> => {
    const requestId = sanitizeRequestId(req.headers.get("x-request-id"));
    const correlationId = sanitizeRequestId(req.headers.get("x-correlation-id") ?? requestId);
    const ctx: RequestContext = { requestId, correlationId, route: opts.name };
    const started = performance.now();

    return runWithContext(ctx, async () => {
      let status = 500;
      let response: Response;
      try {
        const csrf = opts.csrf ?? opts.auth !== "none";
        if (csrf && !isSameOrigin(req)) throw forbidden("Cross-site request blocked");

        const ip = clientIp(req);
        const params = (segment?.params ? await segment.params : {}) as P;
        const base: BaseCtx<P> = { req, params, requestId, ip, ipHash: hashIp(ip) };
        let full: HandlerCtx<P, A>;

        if (opts.auth === "tenant") {
          const auth = await requireTenantContext(opts.roles);
          full = { ...base, auth, user: auth.user } as unknown as HandlerCtx<P, A>;
        } else if (opts.auth === "user") {
          full = { ...base, user: await requireUser() } as unknown as HandlerCtx<P, A>;
        } else if (opts.auth === "platform_admin") {
          full = { ...base, user: await requirePlatformAdmin() } as unknown as HandlerCtx<P, A>;
        } else {
          full = base as HandlerCtx<P, A>;
        }

        if (opts.rateLimit) await enforceRateLimits(opts.rateLimit(full));

        const result = await handler(full);
        response = result instanceof Response ? result : NextResponse.json(result ?? { ok: true });
        status = response.status;
      } catch (err) {
        const appErr =
          err instanceof AppError
            ? err
            : err instanceof ZodError
              ? new AppError(422, "validation_failed", "The request contains invalid fields", formatIssues(err))
              : fromDatabaseError(err);
        if (appErr) {
          response = errorResponse(appErr, requestId);
          status = appErr.status;
          if (status >= 500) logger.warn({ code: appErr.code, msg: appErr.message }, "request_failed");
        } else {
          reportError(err, { kind: "api", route: opts.name });
          if ((err as { name?: string })?.name === "PostgresError") metrics.dbQueryErrors.inc({ kind: "unmapped" });
          response = errorResponse(new AppError(500, "internal_error", "Something went wrong. Please try again."), requestId);
          status = 500;
        }
      }

      const seconds = (performance.now() - started) / 1000;
      metrics.httpRequests.inc({ method: req.method, route: opts.name, status: String(status) });
      metrics.httpDuration.observe({ method: req.method, route: opts.name }, seconds);
      logger.info(
        { method: req.method, route: opts.name, status, durationMs: Math.round(seconds * 1000) },
        "request",
      );
      response.headers.set("x-request-id", requestId);
      if (opts.cors) {
        for (const [k, v] of Object.entries(corsHeaders(req.headers.get("origin")))) response.headers.set(k, v);
      }
      response.headers.set("cache-control", response.headers.get("cache-control") ?? "no-store");
      return response;
    });
  };
}
