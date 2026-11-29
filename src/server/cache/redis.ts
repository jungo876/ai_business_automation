import Redis from "ioredis";
import { env } from "../config/env";
import { logger, errorInfo } from "../observability/logger";

/**
 * Shared Redis connection (optional). Returns undefined when REDIS_URL is not set
 * (development), in which case callers fall back to in-process implementations.
 *
 * Commands fail fast (no offline queue, short timeouts) so a Redis outage degrades
 * features instead of hanging requests.
 */
const g = globalThis as unknown as { __appRedis?: Redis | null };

export function getRedis(): Redis | undefined {
  if (g.__appRedis !== undefined) return g.__appRedis ?? undefined;
  const url = env().REDIS_URL;
  if (!url) {
    g.__appRedis = null;
    return undefined;
  }
  const client = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 2000,
    commandTimeout: 500,
    lazyConnect: false,
    retryStrategy: (times) => Math.min(times * 200, 5000),
  });
  let lastLog = 0;
  client.on("error", (err) => {
    if (Date.now() - lastLog > 30_000) {
      lastLog = Date.now();
      logger.warn({ err: errorInfo(err) }, "redis_error");
    }
  });
  g.__appRedis = client;
  return client;
}

export async function pingRedis(timeoutMs = 1000): Promise<"ok" | "unconfigured" | "down"> {
  const r = getRedis();
  if (!r) return "unconfigured";
  try {
    const res = await Promise.race([
      r.ping(),
      new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), timeoutMs)),
    ]);
    return res === "PONG" ? "ok" : "down";
  } catch {
    return "down";
  }
}

export async function closeRedis(): Promise<void> {
  if (g.__appRedis) {
    await g.__appRedis.quit().catch(() => {});
  }
  g.__appRedis = undefined;
}
