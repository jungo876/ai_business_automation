import { beforeAll, describe, expect, it } from "vitest";
import { BASE, Client, PASSWORD, serverUp, signedUpClient, uniqueEmail } from "./helpers";

const up = await serverUp();

/**
 * HTTP-level tests against a running server (`npm run build && npm start`, or `npm run dev`).
 * They exercise the full stack: proxy, route wrapper, auth cookies, CSRF, rate limits,
 * validation, RLS-backed services and the error envelope.
 */
describe.skipIf(!up)(`API v1 over HTTP (${BASE})`, () => {
  let alice: Awaited<ReturnType<typeof signedUpClient>>;
  let bob: Awaited<ReturnType<typeof signedUpClient>>;

  beforeAll(async () => {
    alice = await signedUpClient("api-alice", "Alice Opticals");
    bob = await signedUpClient("api-bob", "Bob Motors");
  }, 60_000);

  describe("health & headers", () => {
    it("liveness and readiness report status without secrets", async () => {
      const c = new Client();
      const live = await c.req("/api/v1/health/live");
      expect(live.status).toBe(200);
      const ready = await c.req("/api/v1/health/ready");
      expect(ready.status).toBe(200);
      expect(ready.json).toMatchObject({ status: "ready", checks: { database: { status: "ok" } } });
      expect(JSON.stringify(ready.json)).not.toMatch(/postgres:|password|key/i);
    });

    it("sets security headers and a request id", async () => {
      const res = await fetch(`${BASE}/`);
      expect(res.headers.get("x-frame-options")).toBe("DENY");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
      expect(res.headers.get("x-powered-by")).toBeNull();
      const api = await fetch(`${BASE}/api/v1/health/ready`);
      expect(api.headers.get("x-request-id")).toBeTruthy();
    });

    it("lets the widget be embedded but nothing else", async () => {
      const res = await fetch(`${BASE}/widget/wk_${"0".repeat(64)}`);
      expect(res.headers.get("x-frame-options")).toBeNull();
      expect(res.headers.get("content-security-policy")).toContain("frame-ancestors *");
    });
  });

  describe("authentication", () => {
    it("rejects unauthenticated API calls with a 401 envelope", async () => {
      const r = await new Client().req("/api/v1/leads");
      expect(r.status).toBe(401);
      expect(r.json.error).toMatchObject({ code: "unauthorized" });
      expect(r.json.error?.requestId).toBeTruthy();
    });

    it("redirects unauthenticated page visits to login", async () => {
      const r = await new Client().req("/dashboard/leads");
      expect(r.status).toBe(307);
      expect(r.headers.get("location")).toContain("/login?next=%2Fdashboard%2Fleads");
    });

    it("uses generic errors for bad credentials (no account enumeration)", async () => {
      const c = new Client();
      const wrong = await c.req("/api/v1/auth/login", { body: { email: alice.email, password: "WrongPassw0rd" } });
      const nobody = await c.req("/api/v1/auth/login", { body: { email: uniqueEmail("ghost"), password: "WrongPassw0rd" } });
      expect(wrong.status).toBe(401);
      expect(nobody.status).toBe(401);
      expect(wrong.json.error?.message).toBe(nobody.json.error?.message);
    });

    it("locks an account after repeated failed sign-ins (brute-force protection)", async () => {
      const victim = await signedUpClient("api-victim", "Victim Co");
      const statuses: number[] = [];
      for (let i = 0; i < 7; i++) {
        // Different IPs each time: the per-account limit must still trigger.
        const attacker = new Client();
        statuses.push((await attacker.req("/api/v1/auth/login", { body: { email: victim.email, password: `Guess${i}Passw0rd` } })).status);
      }
      expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
      expect(statuses.slice(5).every((s) => s === 429)).toBe(true);
    });

    it("signs out and invalidates the session cookie", async () => {
      const t = await signedUpClient("api-logout", "Logout Ltd");
      expect((await t.client.req("/api/v1/leads")).status).toBe(200);
      await t.client.req("/api/v1/auth/logout", { body: {} });
      expect((await t.client.req("/api/v1/leads")).status).toBe(401);
    });
  });

  describe("CSRF protection", () => {
    it("blocks cross-site state-changing requests", async () => {
      const r = await alice.client.req("/api/v1/leads", { body: { name: "X", email: "x@test.local" }, origin: "https://evil.example" });
      expect(r.status).toBe(403);
      expect(r.json.error?.message).toMatch(/Cross-site/);
    });
    it("blocks cookie-bearing writes without Origin/Referer", async () => {
      const r = await alice.client.req("/api/v1/leads", { body: { name: "X", email: "x@test.local" }, origin: null });
      expect(r.status).toBe(403);
    });
  });

  describe("leads API, validation and tenant isolation", () => {
    let leadId: string;

    it("creates a lead and is idempotent with Idempotency-Key", async () => {
      const key = `idem-${Date.now()}-abc`;
      const body = { name: "Sanjay Kumar", phone: "98765 11111", source: "manual" };
      const r1 = await alice.client.req("/api/v1/leads", { body, headers: { "idempotency-key": key } });
      const r2 = await alice.client.req("/api/v1/leads", { body, headers: { "idempotency-key": key } });
      expect(r1.status).toBe(201);
      expect(r2.status).toBe(201);
      expect(r2.headers.get("idempotent-replayed")).toBe("true");
      expect((r2.json as { id: string }).id).toBe((r1.json as { id: string }).id);
      leadId = (r1.json as { id: string }).id;
      expect((r1.json as { phone: string }).phone).toBe("+919876511111");
    });

    it("returns 422 with field details for invalid input", async () => {
      const r = await alice.client.req("/api/v1/leads", { body: { name: "", email: "nope" } });
      expect(r.status).toBe(422);
      expect(JSON.stringify(r.json.error?.details)).toMatch(/email|name/);
    });

    it("rejects malformed ids and oversized/invalid bodies", async () => {
      expect((await alice.client.req("/api/v1/leads/not-a-uuid")).status).toBe(400);
      const big = await alice.client.req("/api/v1/leads", { body: { name: "x", message: "y".repeat(300_000), email: "a@test.local" } });
      expect(big.status).toBe(413);
    });

    it("another business gets 404 for this lead (no IDOR) and cannot list it", async () => {
      expect((await bob.client.req(`/api/v1/leads/${leadId}`)).status).toBe(404);
      expect((await bob.client.req(`/api/v1/leads/${leadId}`, { method: "PATCH", body: { status: "won" } })).status).toBe(404);
      expect((await bob.client.req(`/api/v1/leads/${leadId}`, { method: "DELETE" })).status).toBe(404);
      const list = await bob.client.req("/api/v1/leads?limit=100");
      expect(((list.json as { items: Array<{ id: string }> }).items ?? []).some((l) => l.id === leadId)).toBe(false);
    });

    it("cannot switch the active business to one you don't belong to", async () => {
      const r = await bob.client.req("/api/v1/tenants/active", { body: { tenantId: alice.tenantId } });
      expect(r.status).toBe(403);
      // A forged cookie is ignored: membership is re-validated server-side.
      bob.client.cookies.set("active_tenant", alice.tenantId);
      const list = await bob.client.req("/api/v1/leads?limit=100");
      expect(list.status).toBe(200);
      expect(((list.json as { items: Array<{ id: string }> }).items ?? []).some((l) => l.id === leadId)).toBe(false);
      bob.client.cookies.delete("active_tenant");
    });

    it("updates status through the API and records the change", async () => {
      const r = await alice.client.req(`/api/v1/leads/${leadId}`, { method: "PATCH", body: { status: "qualified" } });
      expect(r.status).toBe(200);
      const d = await alice.client.req(`/api/v1/leads/${leadId}`);
      const activities = (d.json as { activities: Array<{ type: string }> }).activities;
      expect(activities.map((a) => a.type)).toContain("status_change");
    });
  });

  describe("public widget endpoints", () => {
    let widgetKey: string;
    beforeAll(async () => {
      const s = await alice.client.req("/api/v1/settings/business");
      widgetKey = (s.json as { widgetKey: string }).widgetKey;
    });

    it("serves widget config for a valid key only", async () => {
      const ok = await new Client().req(`/api/v1/public/widget/${widgetKey}`);
      expect(ok.status).toBe(200);
      expect(ok.json).toMatchObject({ businessName: "Alice Opticals" });
      expect(JSON.stringify(ok.json)).not.toMatch(/tenant|id"|limits/);
      expect((await new Client().req(`/api/v1/public/widget/wk_${"1".repeat(64)}`)).status).toBe(404);
    });

    it("captures public leads with CORS, honeypot and per-IP rate limits (429 + Retry-After)", async () => {
      const visitor = new Client();
      const headers = { "x-widget-key": widgetKey };
      const first = await visitor.req("/api/v1/public/leads", { body: { name: "Web Lead", email: uniqueEmail("web") }, headers, origin: "https://customer-site.example" });
      expect(first.status).toBe(201);
      expect(first.headers.get("access-control-allow-origin")).toBe("https://customer-site.example");

      const bot = await visitor.req("/api/v1/public/leads", { body: { name: "Bot", email: uniqueEmail("bot"), website: "http://spam" }, headers });
      expect(bot.status).toBe(201); // pretends success

      let limited: Awaited<ReturnType<Client["req"]>> | null = null;
      for (let i = 0; i < 15; i++) {
        const r = await visitor.req("/api/v1/public/leads", { body: { name: `Flood ${i}`, email: uniqueEmail("flood") }, headers });
        if (r.status === 429) {
          limited = r;
          break;
        }
      }
      expect(limited).not.toBeNull();
      expect(Number(limited!.headers.get("retry-after"))).toBeGreaterThan(0);
      expect(limited!.json.error?.code).toBe("rate_limited");
      expect(limited!.headers.get("access-control-allow-origin")).toBeTruthy(); // errors carry CORS too

      // The honeypot submission did not create a lead.
      const list = await alice.client.req("/api/v1/leads?limit=100&source=website_form");
      const names = ((list.json as { items: Array<{ name: string }> }).items ?? []).map((l) => l.name);
      expect(names).toContain("Web Lead");
      expect(names).not.toContain("Bot");
    });

    it("answers CORS preflight for public endpoints", async () => {
      const res = await fetch(`${BASE}/api/v1/public/leads`, { method: "OPTIONS", headers: { origin: "https://x.example", "access-control-request-method": "POST" } });
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-headers")).toContain("x-widget-key");
    });
  });

  describe("website allow-list for the widget (security review M3)", () => {
    it("blocks unlisted embedding sites and token-less widget calls", async () => {
      const t = await signedUpClient("api-origins", "Origins Ltd");
      await t.client.req("/api/v1/settings/business", { method: "PATCH", body: { allowedOrigins: ["https://shop.example"] } });
      const key = ((await t.client.req("/api/v1/settings/business")).json as { widgetKey: string }).widgetKey;

      const evil = await fetch(`${BASE}/widget/${key}`, { headers: { referer: "https://evil.example/page" } });
      expect(await evil.text()).toContain("not enabled for this website");
      const good = await fetch(`${BASE}/widget/${key}`, { headers: { referer: "https://shop.example/contact" } });
      expect(await good.text()).not.toContain("not enabled for this website");

      const visitor = new Client();
      const body = { name: "Copycat", email: uniqueEmail("cc") };
      // Pretending to be our own iframe without a token:
      expect((await visitor.req("/api/v1/public/leads", { body, headers: { "x-widget-key": key } })).status).toBe(403);
      // Direct cross-origin call from an unlisted site:
      expect((await visitor.req("/api/v1/public/leads", { body, headers: { "x-widget-key": key }, origin: "https://evil.example" })).status).toBe(403);
      // No Origin at all (curl):
      expect((await visitor.req("/api/v1/public/leads", { body, headers: { "x-widget-key": key }, origin: null })).status).toBe(403);
      // Allowed site posting its own form:
      expect((await visitor.req("/api/v1/public/leads", { body, headers: { "x-widget-key": key }, origin: "https://shop.example" })).status).toBe(201);
    });
  });

  describe("roles & platform admin", () => {
    it("business users cannot reach platform-admin APIs", async () => {
      expect((await alice.client.req("/api/v1/admin/tenants")).status).toBe(403);
      expect((await alice.client.req("/api/v1/admin/plans", { body: { id: "free", name: "Free", priceInrMonthly: 0, limits: {} } })).status).toBe(403);
    });

    it("protects metrics and cron endpoints with bearer tokens", async () => {
      const c = new Client();
      expect([401, 404]).toContain((await c.req("/api/v1/metrics")).status);
      expect((await c.req("/api/v1/internal/jobs/run", { body: {}, origin: null })).status).toBe(401);
      expect((await c.req("/api/v1/internal/jobs/run", { body: {}, origin: null, headers: { authorization: "Bearer wrong" } })).status).toBe(401);
    });

    it("rejects whatsapp webhooks without a valid signature", async () => {
      const r = await new Client().req("/api/v1/webhooks/whatsapp", { body: { entry: [] }, origin: null, headers: { "x-hub-signature-256": "sha256=deadbeef" } });
      expect(r.status).toBe(403);
    });
  });

  it("registration enforces password strength server-side", async () => {
    const r = await new Client().req("/api/v1/auth/register", { body: { fullName: "Weak", email: uniqueEmail("weak"), password: "password" } });
    expect(r.status).toBe(422);
    void PASSWORD;
  });
});
