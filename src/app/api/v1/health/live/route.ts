/** Liveness: the process is up and serving. Never touches dependencies. */
export function GET() {
  return Response.json(
    { status: "ok", uptimeSec: Math.round(process.uptime()) },
    { headers: { "cache-control": "no-store", "x-request-id": crypto.randomUUID() } },
  );
}
