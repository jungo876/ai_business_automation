import { AsyncLocalStorage } from "node:async_hooks";

/** Per-request (or per-job) context propagated through async calls. */
export interface RequestContext {
  requestId: string;
  /** Correlation id spanning several requests/jobs (e.g. lead -> workflow -> email). */
  correlationId: string;
  tenantId?: string;
  userId?: string;
  route?: string;
  jobId?: string;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function getContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Mutate the active context (e.g. once auth has resolved the user/tenant). */
export function enrichContext(patch: Partial<RequestContext>): void {
  const ctx = storage.getStore();
  if (ctx) Object.assign(ctx, patch);
}

const ID_RE = /^[A-Za-z0-9._:-]{8,128}$/;

/** Accept an inbound id only if it looks safe; otherwise generate a new one. */
export function sanitizeRequestId(value: string | null | undefined): string {
  if (value && ID_RE.test(value)) return value;
  return crypto.randomUUID();
}
