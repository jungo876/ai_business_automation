import client from "prom-client";

/**
 * Prometheus metrics (per process). Scraped from GET /api/v1/metrics with a bearer
 * token. Each instance exposes its own counters; aggregate them in Prometheus/Grafana.
 */
interface Metrics {
  registry: client.Registry;
  httpRequests: client.Counter<"method" | "route" | "status">;
  httpDuration: client.Histogram<"method" | "route">;
  rateLimited: client.Counter<"policy">;
  rateLimitStoreErrors: client.Counter<"store">;
  aiRequests: client.Counter<"provider" | "kind" | "outcome">;
  aiTokens: client.Counter<"provider" | "direction">;
  aiLatency: client.Histogram<"provider" | "kind">;
  circuitState: client.Gauge<"breaker">;
  jobsProcessed: client.Counter<"type" | "outcome">;
  jobDuration: client.Histogram<"type">;
  dbQueryErrors: client.Counter<"kind">;
}

function create(): Metrics {
  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry });
  return {
    registry,
    httpRequests: new client.Counter({
      name: "http_requests_total",
      help: "HTTP requests handled by API routes",
      labelNames: ["method", "route", "status"],
      registers: [registry],
    }),
    httpDuration: new client.Histogram({
      name: "http_request_duration_seconds",
      help: "API route latency",
      labelNames: ["method", "route"],
      buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30],
      registers: [registry],
    }),
    rateLimited: new client.Counter({
      name: "rate_limit_exceeded_total",
      help: "Requests rejected by rate limiting",
      labelNames: ["policy"],
      registers: [registry],
    }),
    rateLimitStoreErrors: new client.Counter({
      name: "rate_limit_store_errors_total",
      help: "Rate limit store failures (fell back to in-memory)",
      labelNames: ["store"],
      registers: [registry],
    }),
    aiRequests: new client.Counter({
      name: "ai_requests_total",
      help: "LLM / embedding calls",
      labelNames: ["provider", "kind", "outcome"],
      registers: [registry],
    }),
    aiTokens: new client.Counter({
      name: "ai_tokens_total",
      help: "Tokens consumed",
      labelNames: ["provider", "direction"],
      registers: [registry],
    }),
    aiLatency: new client.Histogram({
      name: "ai_request_duration_seconds",
      help: "LLM / embedding latency",
      labelNames: ["provider", "kind"],
      buckets: [0.1, 0.25, 0.5, 1, 2, 4, 8, 15, 30, 60],
      registers: [registry],
    }),
    circuitState: new client.Gauge({
      name: "circuit_breaker_open",
      help: "1 when a circuit breaker is open",
      labelNames: ["breaker"],
      registers: [registry],
    }),
    jobsProcessed: new client.Counter({
      name: "jobs_processed_total",
      help: "Background jobs processed",
      labelNames: ["type", "outcome"],
      registers: [registry],
    }),
    jobDuration: new client.Histogram({
      name: "job_duration_seconds",
      help: "Background job duration",
      labelNames: ["type"],
      buckets: [0.05, 0.1, 0.5, 1, 2, 5, 10, 30, 60, 120, 300],
      registers: [registry],
    }),
    dbQueryErrors: new client.Counter({
      name: "db_errors_total",
      help: "Database errors by kind",
      labelNames: ["kind"],
      registers: [registry],
    }),
  };
}

const g = globalThis as unknown as { __appMetrics?: Metrics };
export const metrics: Metrics = g.__appMetrics ?? create();
if (!g.__appMetrics) g.__appMetrics = metrics;

/** Small JSON snapshot used by the platform-admin operations dashboard. */
export async function metricsSnapshot() {
  const json = await metrics.registry.getMetricsAsJSON();
  const pick = (name: string) => json.find((m) => m.name === name);
  type MetricValue = { value: number; labels: Record<string, string | number> };
  const values = (name: string): MetricValue[] =>
    ((pick(name)?.values ?? []) as MetricValue[]).map((v) => ({ value: v.value, labels: v.labels }));
  return {
    httpRequests: values("http_requests_total"),
    rateLimited: values("rate_limit_exceeded_total"),
    rateLimitStoreErrors: values("rate_limit_store_errors_total"),
    aiRequests: values("ai_requests_total"),
    aiTokens: values("ai_tokens_total"),
    circuitOpen: values("circuit_breaker_open"),
    jobsProcessed: values("jobs_processed_total"),
    processStartedAt: new Date(Date.now() - process.uptime() * 1000).toISOString(),
  };
}
