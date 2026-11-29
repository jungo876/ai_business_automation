import { createHash } from "node:crypto";
import { withServiceTx } from "../db/client";
import { badRequest, conflict } from "../http/errors";

/**
 * Idempotency keys for important POST operations (ADR-009).
 *
 * The client sends `Idempotency-Key: <uuid>`. The first request with a given
 * (scope, key) executes and its response is stored for 24h. Retries with the same key
 * and body get the stored response; the same key with a different body is rejected.
 * A request that is still in flight returns 409 so the client retries later.
 */
export interface StoredResponse {
  status: number;
  body: unknown;
}

const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function readIdempotencyKey(req: Request): string | null {
  const key = req.headers.get("idempotency-key");
  if (!key) return null;
  if (!KEY_RE.test(key)) throw badRequest("Idempotency-Key must be 8-128 characters [A-Za-z0-9_-]");
  return key;
}

export function hashRequest(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(body ?? null)).digest("hex");
}

export async function withIdempotency(
  scope: string,
  key: string | null,
  requestBody: unknown,
  execute: () => Promise<StoredResponse>,
): Promise<StoredResponse & { replayed: boolean }> {
  if (!key) return { ...(await execute()), replayed: false };
  const requestHash = hashRequest(requestBody);

  const claimed = await withServiceTx(async (tx) => {
    await tx`delete from app.idempotency_keys where scope = ${scope} and key = ${key} and expires_at < now()`;
    const inserted = await tx`
      insert into app.idempotency_keys (scope, key, request_hash)
      values (${scope}, ${key}, ${requestHash})
      on conflict (scope, key) do nothing
      returning key`;
    if (inserted.length > 0) return { claimed: true as const };
    const [row] = await tx<{ request_hash: string; response_status: number | null; response_body: unknown }[]>`
      select request_hash, response_status, response_body from app.idempotency_keys
      where scope = ${scope} and key = ${key}`;
    return { claimed: false as const, row };
  });

  if (!claimed.claimed) {
    const row = claimed.row;
    if (!row) throw conflict("Idempotency key state changed; retry the request");
    if (row.request_hash !== requestHash) {
      throw badRequest("Idempotency-Key was already used with a different request body");
    }
    if (row.response_status === null) throw conflict("A request with this Idempotency-Key is still being processed");
    return { status: row.response_status, body: row.response_body, replayed: true };
  }

  try {
    const result = await execute();
    await withServiceTx((tx) => tx`
      update app.idempotency_keys
         set response_status = ${result.status}, response_body = ${JSON.stringify(result.body)}::jsonb
       where scope = ${scope} and key = ${key}`);
    return { ...result, replayed: false };
  } catch (err) {
    // Failed requests release the key so the client can retry with the same key.
    await withServiceTx((tx) => tx`delete from app.idempotency_keys where scope = ${scope} and key = ${key}`);
    throw err;
  }
}
