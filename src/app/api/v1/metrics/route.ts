import { env } from "@/server/config/env";
import { metrics } from "@/server/observability/metrics";
import { bearerMatches } from "@/server/http/public";

/** Prometheus scrape endpoint. Disabled unless METRICS_TOKEN is set. */
export async function GET(req: Request) {
  const token = env().METRICS_TOKEN;
  if (!token) return new Response("Not found", { status: 404 });
  if (!bearerMatches(req, token)) return new Response("Unauthorized", { status: 401 });
  return new Response(await metrics.registry.metrics(), {
    headers: { "content-type": metrics.registry.contentType, "cache-control": "no-store" },
  });
}
