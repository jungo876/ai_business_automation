import { randomUUID } from "node:crypto";

export const BASE = process.env.API_BASE_URL ?? "http://localhost:3000";

/** Minimal cookie jar so tests behave like a browser session. */
export class Client {
  cookies = new Map<string, string>();
  constructor(
    private readonly ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`,
  ) {}

  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }

  async req(path: string, init: { method?: string; body?: unknown; headers?: Record<string, string>; origin?: string | null } = {}) {
    const headers: Record<string, string> = {
      "x-forwarded-for": this.ip,
      ...(this.cookies.size ? { cookie: this.cookieHeader() } : {}),
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      ...(init.origin === null ? {} : { origin: init.origin ?? BASE }),
      ...init.headers,
    };
    const res = await fetch(`${BASE}${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      redirect: "manual",
    });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";");
      const idx = pair.indexOf("=");
      const name = pair.slice(0, idx);
      const value = pair.slice(idx + 1);
      if (!value || /max-age=0/i.test(c) || /expires=thu, 01 jan 1970/i.test(c)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      /* not json */
    }
    return { status: res.status, headers: res.headers, json: json as Record<string, unknown> & { error?: { code: string; message: string; requestId?: string; details?: unknown } } };
  }
}

export const PASSWORD = "TestPassw0rd!";
export const uniqueEmail = (p: string) => `${p}-${randomUUID().slice(0, 8)}@test.local`;

export async function serverUp(): Promise<boolean> {
  try {
    const r = await fetch(`${BASE}/api/v1/health/live`, { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch {
    return false;
  }
}

/** Register + sign in + create a business. Returns a logged-in client. */
export async function signedUpClient(prefix: string, businessName: string) {
  const c = new Client();
  const email = uniqueEmail(prefix);
  const reg = await c.req("/api/v1/auth/register", { body: { fullName: `${prefix} user`, email, password: PASSWORD } });
  if (reg.status !== 200) throw new Error(`register failed ${reg.status} ${JSON.stringify(reg.json)}`);
  if (!c.cookies.size) {
    const login = await c.req("/api/v1/auth/login", { body: { email, password: PASSWORD } });
    if (login.status !== 200) throw new Error(`login failed ${login.status}`);
  }
  const ob = await c.req("/api/v1/onboarding", { body: { businessName } });
  if (ob.status !== 201) throw new Error(`onboarding failed ${ob.status} ${JSON.stringify(ob.json)}`);
  return { client: c, email, tenantId: (ob.json as { tenantId: string }).tenantId };
}
