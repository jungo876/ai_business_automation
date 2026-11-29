import { randomUUID } from "node:crypto";
import { hostname } from "node:os";
import { withServiceTx } from "../db/client";
import { runWithContext } from "../observability/context";
import { logger, errorInfo } from "../observability/logger";
import { metrics } from "../observability/metrics";
import { reportError } from "../observability/alerts";
import { claimJobs, completeJob, failJob, type Job } from "./queue";
import { handlers } from "./handlers";

export const WORKER_ID = `${hostname()}:${process.pid}:${randomUUID().slice(0, 6)}`;

/** Execute one claimed job with logging, metrics and correct completion/failure handling. */
export async function executeJob(job: Job): Promise<"succeeded" | "retry" | "dead" | "failed"> {
  return runWithContext(
    { requestId: `job-${job.id}`, correlationId: String(job.payload.correlationId ?? `job-${job.id}`), jobId: job.id, tenantId: job.tenant_id ?? undefined },
    async () => {
      const handler = handlers[job.type];
      const started = performance.now();
      try {
        if (!handler) throw new Error(`No handler registered for job type '${job.type}'`);
        await handler(job);
        await withServiceTx((tx) => completeJob(tx, job.id));
        metrics.jobsProcessed.inc({ type: job.type, outcome: "succeeded" });
        logger.info({ type: job.type, attempt: job.attempts, ms: Math.round(performance.now() - started) }, "job_succeeded");
        return "succeeded" as const;
      } catch (err) {
        const outcome = await withServiceTx((tx) => failJob(tx, job, err));
        metrics.jobsProcessed.inc({ type: job.type, outcome });
        const log = { type: job.type, attempt: job.attempts, maxAttempts: job.max_attempts, outcome, err: errorInfo(err) };
        if (outcome === "dead") reportError(err, { kind: "job_dead", jobType: job.type, jobId: job.id });
        else logger.warn(log, "job_failed");
        return outcome;
      } finally {
        metrics.jobDuration.observe({ type: job.type }, (performance.now() - started) / 1000);
      }
    },
  );
}

/**
 * Process jobs until the queue is empty, `maxJobs` were handled, or `budgetMs`
 * elapsed. Used by the serverless cron endpoint and JOB_RUNNER=inline mode.
 */
export async function runJobsOnce(opts: { maxJobs?: number; budgetMs?: number; concurrency?: number } = {}) {
  const maxJobs = opts.maxJobs ?? 50;
  const deadline = Date.now() + (opts.budgetMs ?? 25_000);
  const concurrency = opts.concurrency ?? 4;
  let processed = 0;
  const summary: Record<string, number> = {};
  while (processed < maxJobs && Date.now() < deadline) {
    const jobs = await withServiceTx((tx) => claimJobs(tx, WORKER_ID, Math.min(concurrency, maxJobs - processed)));
    if (jobs.length === 0) break;
    const results = await Promise.all(jobs.map((j) => executeJob(j)));
    for (const r of results) summary[r] = (summary[r] ?? 0) + 1;
    processed += jobs.length;
  }
  return { processed, summary };
}

let inlineRunning = false;
/** Fire-and-forget inline processing (JOB_RUNNER=inline), at most one loop per process. */
export function kickInlineRunner(): void {
  if (inlineRunning) return;
  inlineRunning = true;
  void runJobsOnce({ maxJobs: 20, budgetMs: 20_000 })
    .catch((err) => logger.error({ err: errorInfo(err) }, "inline_runner_failed"))
    .finally(() => {
      inlineRunning = false;
    });
}
