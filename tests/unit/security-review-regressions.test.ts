import { describe, expect, it } from "vitest";
import { sameOriginPath } from "@/lib/safe-redirect";
import { readBodyLimited, readJson } from "@/server/http/request";
import { isEmbedAllowed, issueWidgetToken, verifyWidgetToken } from "@/server/services/widget-token";
import { z } from "zod";

/** Regression tests for findings from the internal security review (see SECURITY.md). */
describe("M1/L1 open redirect", () => {
  const O = "https://app.example";
  it("accepts same-origin paths", () => {
    expect(sameOriginPath("/dashboard/leads?x=1#a", O)).toBe("/dashboard/leads?x=1#a");
  });
  it.each(["//evil.com", "/\\evil.com", "/\t/evil.com", "/%09/evil.com".replace("%09", "\t"), "/\n/evil.com", "https://evil.com", "javascript:alert(1)", "", null])(
    "rejects %j",
    (next) => {
      expect(sameOriginPath(next as string | null, O)).toBeNull();
    },
  );
});

function chunkedRequest(totalBytes: number, chunk = 64 * 1024): Request {
  let sent = 0;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) return controller.close();
      const n = Math.min(chunk, totalBytes - sent);
      sent += n;
      controller.enqueue(new Uint8Array(n).fill(0x61));
    },
  });
  return new Request("http://x/", { method: "POST", body: stream, headers: { "content-type": "application/json" }, duplex: "half" } as RequestInit);
}

describe("M4 body size limits without Content-Length", () => {
  it("aborts chunked bodies at the limit instead of buffering everything", async () => {
    const req = chunkedRequest(50 * 1024 * 1024);
    await expect(readBodyLimited(req, 256 * 1024)).rejects.toMatchObject({ status: 413 });
  });
  it("readJson enforces the limit on streamed bodies", async () => {
    await expect(readJson(chunkedRequest(1024 * 1024), z.object({}), 1000)).rejects.toMatchObject({ status: 413 });
  });
});

describe("M3 widget embed tokens", () => {
  const key = `wk_${"a".repeat(64)}`;
  it("round-trips and binds to key + origin", () => {
    const t = issueWidgetToken(key, "https://shop.example");
    expect(verifyWidgetToken(t, key)).toEqual({ origin: "https://shop.example" });
    expect(verifyWidgetToken(t, `wk_${"b".repeat(64)}`)).toBeNull();
  });
  it("rejects tampered and expired tokens", () => {
    const t = issueWidgetToken(key, "https://shop.example");
    const [body, mac] = t.split(".");
    const forgedBody = Buffer.from(JSON.stringify({ k: key, o: "https://evil.example", e: 9e12 })).toString("base64url");
    expect(verifyWidgetToken(`${forgedBody}.${mac}`, key)).toBeNull();
    expect(verifyWidgetToken(`${body}.x${mac.slice(1)}`, key)).toBeNull();
    const old = issueWidgetToken(key, "https://shop.example", 1000);
    expect(verifyWidgetToken(old, key)).toBeNull();
  });
  it("checks embed origins against the allow-list", () => {
    expect(isEmbedAllowed("https://evil.example", [], "https://app")).toBe(true);
    expect(isEmbedAllowed("https://evil.example", ["https://shop.example"], "https://app")).toBe(false);
    expect(isEmbedAllowed(null, ["https://shop.example"], "https://app")).toBe(false);
    expect(isEmbedAllowed("https://app", ["https://shop.example"], "https://app")).toBe(true);
  });
});
