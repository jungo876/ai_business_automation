import "server-only";
import { NextResponse } from "next/server";
import { actorFrom, type Actor } from "../services/context";
import type { TenantContext } from "../auth/session";
import { env } from "../config/env";
import { kickInlineRunner } from "../jobs/runner";

export function actor(ctx: { auth: TenantContext; ipHash: string }): Actor {
  return actorFrom(ctx.auth, ctx.ipHash);
}

export function created(body: unknown): NextResponse {
  return NextResponse.json(body, { status: 201 });
}

export function noContent(): Response {
  return new Response(null, { status: 204 });
}

/** In JOB_RUNNER=inline mode, process queued jobs after the response is sent. */
export function afterWrite(): void {
  if (env().JOB_RUNNER === "inline") kickInlineRunner();
}

/** Only allow same-site relative redirect targets (prevents open redirects). */
export function safeNextPath(next: string | null | undefined, fallback = "/dashboard"): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  return next.slice(0, 300);
}
