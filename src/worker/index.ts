/**
 * Background worker process.
 *
 *   npm run worker            (development, uses .env.local)
 *   node --conditions=react-server --import tsx src/worker/index.ts   (production image)
 *
 * - Polls the Postgres job queue with FOR UPDATE SKIP LOCKED (safe to run many replicas).
 * - Reclaims jobs whose worker died (lease expiry) and runs hourly maintenance.
 * - Graceful shutdown: on SIGTERM/SIGINT stops claiming, waits for in-flight jobs
 *   (up to 30s), then closes the DB pool.
 */
import { createServer } from "node:http";
import { env } from "@/server/config/env";
import { closeDb, withServiceTx } from "@/server/db/client";
import { closeRedis } from "@/server/cache/redis";
import { claimJobs, enqueueJob, reclaimStaleJobs } from "@/server/jobs/queue";
import { WORKER_ID, executeJob } from "@/server/jobs/runner";
import { logger, errorInfo } from "@/server/observability/logger";
import { metrics } from "@/server/observability/metrics";
import { sleep } from "@/server/resilience";

process.env.SERVICE_NAME ??= "worker";

const e = env();
let stopping = false;
const inFlight = new Set<Promise<unknown>>();
let lastBeat = Date.now();

async function scheduleMaintenance() {
  const hourKey = new Date().toISOString().slice(0, 13); // YYYY-MM-DDTHH
  await withServiceTx((tx) =>
    enqueueJob(tx, { tenantId: null, type: "maintenance.cleanup", idempotencyKey: `cleanup:${hourKey}`, priority: 500 }),
  );
}

async function loop() {
  let lastReclaim = 0;
  let lastMaintenance = 0;
  logger.info({ workerId: WORKER_ID, concurrency: e.WORKER_CONCURRENCY }, "worker_started");

  while (!stopping) {
    lastBeat = Date.now();
    try {
      if (Date.now() - lastReclaim > 60_000) {
        lastReclaim = Date.now();
        const n = await withServiceTx((tx) => reclaimStaleJobs(tx, e.JOB_LEASE_SECONDS));
        if (n) logger.warn({ reclaimed: n }, "stale_jobs_reclaimed");
      }
      if (Date.now() - lastMaintenance > 15 * 60_000) {
        lastMaintenance = Date.now();
        await scheduleMaintenance();
      }

      const free = e.WORKER_CONCURRENCY - inFlight.size;
      if (free > 0) {
        const jobs = await withServiceTx((tx) => claimJobs(tx, WORKER_ID, free));
        for (const job of jobs) {
          const p: Promise<unknown> = executeJob(job).finally(() => inFlight.delete(p));
          inFlight.add(p);
        }
        if (jobs.length === free) continue; // queue is busy: poll again immediately
      }
    } catch (err) {
      logger.error({ err: errorInfo(err) }, "worker_loop_error");
      await sleep(Math.min(10_000, e.WORKER_POLL_INTERVAL_MS * 4));
    }
    await sleep(e.WORKER_POLL_INTERVAL_MS);
  }
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info({ signal, inFlight: inFlight.size }, "worker_shutting_down");
  const timeout = sleep(30_000).then(() => "timeout");
  const result = await Promise.race([Promise.allSettled([...inFlight]).then(() => "drained"), timeout]);
  if (result === "timeout") logger.warn({ inFlight: inFlight.size }, "worker_shutdown_timeout_jobs_will_be_reclaimed");
  await closeDb().catch(() => {});
  await closeRedis().catch(() => {});
  logger.info("worker_stopped");
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("unhandledRejection", (reason) => logger.error({ err: errorInfo(reason) }, "unhandled_rejection"));

// Tiny health/metrics server for container orchestrators (liveness = loop heartbeat).
const port = Number(process.env.WORKER_HEALTH_PORT ?? 9464);
createServer(async (req, res) => {
  if (req.url === "/healthz") {
    const healthy = Date.now() - lastBeat < Math.max(60_000, e.WORKER_POLL_INTERVAL_MS * 20);
    res.writeHead(healthy ? 200 : 503, { "content-type": "application/json" });
    res.end(JSON.stringify({ status: healthy ? "ok" : "stalled", inFlight: inFlight.size, workerId: WORKER_ID }));
    return;
  }
  if (req.url === "/metrics") {
    const auth = req.headers.authorization ?? "";
    if (!e.METRICS_TOKEN || auth !== `Bearer ${e.METRICS_TOKEN}`) {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { "content-type": metrics.registry.contentType });
    res.end(await metrics.registry.metrics());
    return;
  }
  res.writeHead(404).end();
})
  .listen(port, () => logger.info({ port }, "worker_health_server_listening"))
  .on("error", (err) => logger.warn({ err: errorInfo(err) }, "worker_health_server_failed"));

void loop();
