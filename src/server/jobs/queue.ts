import type { Db } from "../db/client";
import { backoffDelay } from "../resilience";
import { jsonb } from "@/server/db/client";

/**
 * Postgres-backed job queue (ADR-004).
 *
 * - Enqueue inside the same transaction as the data change (transactional outbox),
 *   so a job exists if and only if the change committed.
 * - Workers claim with `FOR UPDATE SKIP LOCKED`, so any number of workers on any number
 *   of machines can poll concurrently without double-processing.
 * - A lease (locked_at) lets crashed workers' jobs be reclaimed.
 * - Failures retry with exponential backoff + jitter, then move to `dead`.
 * - Handlers must be idempotent: a job may run more than once after a crash.
 */

export interface Job {
  id: string;
  tenant_id: string | null;
  type: string;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
  created_at: Date;
}

export interface EnqueueOptions {
  tenantId: string | null;
  type: string;
  payload?: Record<string, unknown>;
  /** Absolute time (avoid: subject to app-server clock skew). Prefer delayMs. */
  runAt?: Date;
  /** Delay relative to the DATABASE clock. Default: due immediately (DB now()). */
  delayMs?: number;
  idempotencyKey?: string;
  maxAttempts?: number;
  priority?: number;
}

/** Permanent failure: do not retry. */
export class PermanentJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PermanentJobError";
  }
}

export async function enqueueJob(db: Db, opts: EnqueueOptions): Promise<string | null> {
  const rows = await db<{ id: string | null }[]>`
    select app.enqueue_job(
      ${opts.tenantId}::uuid,
      ${opts.type},
      ${jsonb(opts.payload ?? {})},
      ${
        opts.delayMs
          ? db`now() + (${Math.max(0, Math.round(opts.delayMs))}::bigint * interval '1 millisecond')`
          : opts.runAt
            ? db`${opts.runAt.toISOString()}::timestamptz`
            : db`null::timestamptz`
      },
      ${opts.idempotencyKey ?? null},
      ${opts.maxAttempts ?? 5},
      ${opts.priority ?? 100}
    )::text as id`;
  return rows[0]?.id ?? null;
}

export async function claimJobs(db: Db, workerId: string, limit: number, types?: string[]): Promise<Job[]> {
  const typeFilter = types && types.length ? db`and type = any(${types}::text[])` : db``;
  return db<Job[]>`
    with next as (
      select id from app.jobs
      where status = 'queued' and run_at <= now() ${typeFilter}
      order by priority asc, run_at asc
      limit ${limit}
      for update skip locked
    )
    update app.jobs j
       set status = 'running', locked_at = now(), locked_by = ${workerId}, attempts = j.attempts + 1
      from next
     where j.id = next.id
    returning j.id::text as id, j.tenant_id, j.type, j.payload, j.attempts, j.max_attempts, j.created_at`;
}

export async function completeJob(db: Db, id: string): Promise<void> {
  await db`
    update app.jobs set status = 'succeeded', completed_at = now(), locked_at = null, last_error = null
    where id = ${id} and status = 'running'`;
}

export async function failJob(db: Db, job: Job, err: unknown): Promise<"retry" | "dead" | "failed"> {
  const message = (err instanceof Error ? `${err.name}: ${err.message}` : String(err)).slice(0, 2000);
  if (err instanceof PermanentJobError) {
    await db`update app.jobs set status = 'failed', last_error = ${message}, locked_at = null, completed_at = now()
             where id = ${job.id}`;
    return "failed";
  }
  if (job.attempts >= job.max_attempts) {
    await db`update app.jobs set status = 'dead', last_error = ${message}, locked_at = null, completed_at = now()
             where id = ${job.id}`;
    return "dead";
  }
  // Backoff grows with attempts: ~2s, 4s, 8s ... capped at 15 minutes (with jitter, min 1s).
  const delayMs = Math.max(1000, backoffDelay(job.attempts, 2000, 15 * 60 * 1000));
  await db`
    update app.jobs
       set status = 'queued', last_error = ${message}, locked_at = null, locked_by = null,
           run_at = now() + (${delayMs}::bigint * interval '1 millisecond')
     where id = ${job.id}`;
  return "retry";
}

/** Return jobs whose worker died mid-run back to the queue. */
export async function reclaimStaleJobs(db: Db, leaseSeconds: number): Promise<number> {
  const rows = await db`
    update app.jobs
       set status = case when attempts >= max_attempts then 'dead' else 'queued' end,
           locked_at = null, locked_by = null,
           last_error = coalesce(last_error, '') || ' [lease expired: worker presumed dead]',
           completed_at = case when attempts >= max_attempts then now() else null end
     where status = 'running' and locked_at < now() - (${leaseSeconds}::int * interval '1 second')
    returning id`;
  return rows.length;
}

export async function retryDeadJob(db: Db, id: string): Promise<boolean> {
  const rows = await db`
    update app.jobs set status = 'queued', attempts = 0, run_at = now(), last_error = null, completed_at = null
    where id = ${id} and status in ('dead', 'failed') returning id`;
  return rows.length > 0;
}

export async function queueStats(db: Db) {
  return db<{ status: string; type: string; count: number; oldest: Date | null }[]>`
    select status, type, count(*)::int as count, min(created_at) as oldest
    from app.jobs
    where status in ('queued', 'running', 'dead', 'failed') or completed_at > now() - interval '24 hours'
    group by status, type
    order by status, type`;
}
