import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIp, isSameOrigin, readJson, uuidParam } from "@/server/http/request";
import { fromDatabaseError, AppError } from "@/server/http/errors";
import { OpenAiCompatibleChat, OpenAiCompatibleEmbeddings } from "@/server/ai/providers/openai-compatible";
import { UpstreamError } from "@/server/resilience";
import { z } from "zod";

const req = (method: string, headers: Record<string, string>, url = "http://localhost:3000/api/v1/leads") =>
  new Request(url, { method, headers });

describe("CSRF origin check", () => {
  it("allows safe methods", () => {
    expect(isSameOrigin(req("GET", { origin: "https://evil.example" }))).toBe(true);
  });
  it("allows same-origin and blocks cross-site state changes", () => {
    expect(isSameOrigin(req("POST", { origin: "http://localhost:3000", host: "localhost:3000" }))).toBe(true);
    expect(isSameOrigin(req("POST", { origin: "https://evil.example", host: "localhost:3000", cookie: "sb=1" }))).toBe(false);
    expect(isSameOrigin(req("DELETE", { referer: "https://evil.example/x", host: "localhost:3000" }))).toBe(false);
  });
  it("treats cookie-bearing requests without Origin/Referer as cross-site", () => {
    expect(isSameOrigin(req("POST", { cookie: "sb-access-token=1", host: "localhost:3000" }))).toBe(false);
    expect(isSameOrigin(req("POST", { host: "localhost:3000" }))).toBe(true); // server-to-server, no cookies
  });
});

describe("request helpers", () => {
  it("takes the client IP from the right of X-Forwarded-For (spoof-resistant)", () => {
    expect(clientIp(req("GET", { "x-forwarded-for": "6.6.6.6, 203.0.113.5" }))).toBe("203.0.113.5");
    expect(clientIp(req("GET", { "x-forwarded-for": "not-an-ip" }))).toBe("unknown");
    expect(clientIp(req("GET", {}))).toBe("unknown");
  });
  it("validates UUID params", () => {
    expect(uuidParam("6f9619ff-8b86-d011-b42d-00cf4fc964ff")).toBe("6f9619ff-8b86-d011-b42d-00cf4fc964ff");
    expect(() => uuidParam("1 or 1=1")).toThrow(AppError);
  });
  it("rejects wrong content-type, malformed JSON and oversized bodies", async () => {
    const schema = z.object({ a: z.string() });
    await expect(readJson(new Request("http://x", { method: "POST", body: "{}", headers: { "content-type": "text/plain" } }), schema)).rejects.toMatchObject({ status: 400 });
    await expect(readJson(new Request("http://x", { method: "POST", body: "{bad", headers: { "content-type": "application/json" } }), schema)).rejects.toMatchObject({ status: 400 });
    await expect(
      readJson(new Request("http://x", { method: "POST", body: JSON.stringify({ a: "x".repeat(2000) }), headers: { "content-type": "application/json" } }), schema, 100),
    ).rejects.toMatchObject({ status: 413 });
    await expect(readJson(new Request("http://x", { method: "POST", body: "{}", headers: { "content-type": "application/json" } }), schema)).rejects.toMatchObject({ status: 422 });
  });
});

describe("database error mapping", () => {
  const pg = (code: string, message = "m") => Object.assign(new Error(message), { name: "PostgresError", code });
  it("maps RLS/permission, constraint and timeout errors to safe HTTP errors", () => {
    expect(fromDatabaseError(pg("42501", "new row violates row-level security policy"))?.status).toBe(403);
    expect(fromDatabaseError(pg("23505"))?.status).toBe(409);
    expect(fromDatabaseError(pg("57014"))?.status).toBe(503);
    expect(fromDatabaseError(new Error("not pg"))).toBeUndefined();
    // The raw RLS message is not leaked to clients.
    expect(fromDatabaseError(pg("42501", "new row violates row-level security policy for table leads"))?.message).not.toMatch(/row-level/);
  });
});

describe("OpenAI-compatible provider", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("parses a valid chat completion", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ model: "m", choices: [{ message: { content: " Hello [1] " }, finish_reason: "stop" }], usage: { prompt_tokens: 10, completion_tokens: 3 } })));
    const p = new OpenAiCompatibleChat("http://llm/v1", "m");
    const r = await p.chat({ system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 50, temperature: 0 });
    expect(r).toMatchObject({ text: "Hello [1]", promptTokens: 10, completionTokens: 3, finishReason: "stop" });
  });

  it("treats malformed responses as retryable upstream errors (never returns undefined)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ unexpected: true })));
    const p = new OpenAiCompatibleChat("http://llm/v1", "m");
    await expect(p.chat({ system: "s", messages: [], maxTokens: 5, temperature: 0 })).rejects.toBeInstanceOf(UpstreamError);
  });

  it("maps HTTP status to retryability and Retry-After", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("slow down", { status: 429, headers: { "retry-after": "3" } })));
    const p = new OpenAiCompatibleChat("http://llm/v1", "m");
    const err = (await p.chat({ system: "s", messages: [], maxTokens: 5, temperature: 0 }).catch((e) => e)) as UpstreamError;
    expect(err.retryable).toBe(true);
    expect(err.retryAfterMs).toBe(3000);

    vi.stubGlobal("fetch", vi.fn(async () => new Response("bad key", { status: 401 })));
    const err2 = (await p.chat({ system: "s", messages: [], maxTokens: 5, temperature: 0 }).catch((e) => e)) as UpstreamError;
    expect(err2.retryable).toBe(false);
  });

  it("rejects embeddings whose dimension does not match configuration", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: [{ index: 0, embedding: [0.1, 0.2, 0.3] }] })));
    const e = new OpenAiCompatibleEmbeddings("http://llm/v1", "m", 768, undefined, { query: "", document: "" });
    await expect(e.embed(["x"], "query")).rejects.toThrow(/dimension/);
  });

  it("applies task prefixes and keeps result order by index", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { input: string[] };
      expect(body.input).toEqual(["search_document: a", "search_document: b"]);
      return Response.json({ data: [{ index: 1, embedding: [0, 1] }, { index: 0, embedding: [1, 0] }], usage: { total_tokens: 4 } });
    });
    vi.stubGlobal("fetch", fetchMock);
    const e = new OpenAiCompatibleEmbeddings("http://llm/v1", "m", 2, undefined, { query: "search_query: ", document: "search_document: " });
    const r = await e.embed(["a", "b"], "document");
    expect(r.vectors).toEqual([[1, 0], [0, 1]]);
    expect(r.tokens).toBe(4);
  });
});
