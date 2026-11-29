import { route } from "@/server/http/handler";
import { unauthorized } from "@/server/http/errors";
import { env } from "@/server/config/env";
import { bearerMatches } from "@/server/http/public";
import { runJobsOnce } from "@/server/jobs/runner";
import { withServiceTx } from "@/server/db/client";
import { enqueueJob, reclaimStaleJobs } from "@/server/jobs/queue";

/**
 * Cron trigger for serverless deployments without a long-running worker:
 *   curl -X POST -H "Authorization: Bearer $CRON_SECRET" https://app/api/v1/internal/jobs/run
 * Processes jobs for up to ~25s. Safe to call concurrently (SKIP LOCKED).
 */
export const POST = route({ name: "internal.jobs_run", auth: "none", csrf: false }, async (ctx) => {
  if (!bearerMatches(ctx.req, env().CRON_SECRET)) throw unauthorized("Invalid cron secret");
  await withServiceTx(async (tx) => {
    await reclaimStaleJobs(tx, env().JOB_LEASE_SECONDS);
    const hourKey = new Date().toISOString().slice(0, 13);
    await enqueueJob(tx, { tenantId: null, type: "maintenance.cleanup", idempotencyKey: `cleanup:${hourKey}`, priority: 500 });
  });
  return runJobsOnce({ maxJobs: 100, budgetMs: 25_000 });
});
