/**
 * Load test with autocannon against a running server.
 *
 *   npm run load:test                         # defaults to http://localhost:3000
 *   BASE_URL=https://staging.example npm run load:test
 *   LOAD_CONNECTIONS=50 LOAD_SECONDS=20 npm run load:test
 *
 * Scenarios (each reported separately):
 *   1. liveness              - raw framework overhead
 *   2. readiness             - DB + Redis round trip
 *   3. landing page          - server-rendered marketing page (+ DB pricing query)
 *   4. widget config         - public, cached tenant lookup + rate limiting (Redis)
 *   5. authenticated leads   - full stack: session verification, RLS transaction, query
 *
 * Results are printed as a table and written to load-test-results.json. Rate limits
 * apply: the scripts spread requests over random X-Forwarded-For addresses so the
 * per-IP limiter does not dominate (only works when TRUST_PROXY_HEADERS=true).
 */
import autocannon from "autocannon";
import { writeFile } from "node:fs/promises";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const CONNECTIONS = Number(process.env.LOAD_CONNECTIONS ?? 25);
const DURATION = Number(process.env.LOAD_SECONDS ?? 10);

interface Scenario {
  name: string;
  path: string;
  headers?: Record<string, string>;
  rotateIp?: boolean;
}

async function login(): Promise<string | null> {
  const email = process.env.LOAD_EMAIL ?? "owner@demo.local";
  const password = process.env.LOAD_PASSWORD ?? "DemoPassw0rd!";
  const res = await fetch(`${BASE}/api/v1/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": "10.99.99.99" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return null;
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function widgetKey(cookie: string | null): Promise<string | null> {
  if (!cookie) return null;
  const res = await fetch(`${BASE}/api/v1/settings/business`, { headers: { cookie } });
  if (!res.ok) return null;
  return ((await res.json()) as { widgetKey: string }).widgetKey;
}

function run(s: Scenario): Promise<autocannon.Result> {
  return new Promise((resolve, reject) => {
    const inst = autocannon(
      {
        url: `${BASE}${s.path}`,
        connections: CONNECTIONS,
        duration: DURATION,
        headers: s.headers,
        setupClient: s.rotateIp
          ? (client) => {
              client.setHeaders({ ...(s.headers ?? {}), "x-forwarded-for": `10.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}.${(Math.random() * 250) | 0}` });
            }
          : undefined,
      },
      (err, res) => (err ? reject(err) : resolve(res)),
    );
    void inst;
  });
}

async function main() {
  const cookie = await login();
  const key = await widgetKey(cookie);
  const scenarios: Scenario[] = [
    { name: "liveness", path: "/api/v1/health/live" },
    { name: "readiness (db+redis)", path: "/api/v1/health/ready" },
    { name: "landing page (SSR)", path: "/" },
    ...(key ? [{ name: "widget config (public, rate-limited)", path: `/api/v1/public/widget/${key}`, rotateIp: true }] : []),
    ...(cookie ? [{ name: "leads list (auth + RLS)", path: "/api/v1/leads?limit=25", headers: { cookie } }] : []),
  ];
  if (!cookie) console.warn("! Could not log in as the demo owner (run `npm run seed:demo`); skipping authenticated scenario.");

  const rows: Array<Record<string, string | number>> = [];
  for (const s of scenarios) {
    process.stdout.write(`running ${s.name} (${CONNECTIONS} connections, ${DURATION}s)... `);
    const r = await run(s);
    const non2xx = r.non2xx;
    rows.push({
      scenario: s.name,
      "req/s (avg)": Math.round(r.requests.average),
      "p50 ms": r.latency.p50,
      "p90 ms": r.latency.p90,
      "p99 ms": r.latency.p99,
      requests: r.requests.total,
      "non-2xx": non2xx,
      errors: r.errors + r.timeouts,
    });
    console.log("done");
  }
  console.table(rows);
  await writeFile(
    "load-test-results.json",
    JSON.stringify({ base: BASE, connections: CONNECTIONS, durationSec: DURATION, at: new Date().toISOString(), rows }, null, 2),
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
