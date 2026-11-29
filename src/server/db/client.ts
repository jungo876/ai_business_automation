import postgres, { type ISql, type Sql } from "postgres";
import { env } from "../config/env";
import { logger } from "../observability/logger";

/**
 * Database access.
 *
 * Two execution contexts exist and every repository function receives one of them:
 *
 *   withUserTx(...)    - runs inside a transaction as the `authenticated` role with the
 *                        caller's verified JWT claims, so Postgres RLS policies apply.
 *                        Used by every authenticated API request.
 *   withServiceTx(...) - runs as the connection owner (RLS bypassed). Used only by the
 *                        job worker and anonymous public endpoints, which MUST filter
 *                        by tenant_id explicitly. Grep for `withServiceTx` in reviews.
 */
export type Db = ISql;

export interface DbUser {
  userId: string;
  email?: string | null;
}

const g = globalThis as unknown as { __appSql?: Sql };

function createSql(): Sql {
  const e = env();
  const sql = postgres(e.DATABASE_URL, {
    max: e.DATABASE_POOL_MAX,
    idle_timeout: 30,
    max_lifetime: 60 * 30,
    connect_timeout: 10,
    prepare: e.DATABASE_PREPARED_STATEMENTS,
    ssl: e.DATABASE_SSL === "disable" ? false : e.DATABASE_SSL,
    connection: {
      application_name: process.env.SERVICE_NAME ?? "web",
      statement_timeout: e.DATABASE_STATEMENT_TIMEOUT_MS,
      search_path: "app,public,extensions",
    },
    onnotice: () => {},
    transform: { undefined: null },
  });
  logger.info({ poolMax: e.DATABASE_POOL_MAX }, "db_pool_created");
  return sql;
}

export function sql(): Sql {
  if (!g.__appSql) g.__appSql = createSql();
  return g.__appSql;
}

export async function withUserTx<T>(user: DbUser, fn: (tx: Db) => Promise<T>): Promise<T> {
  const claims = JSON.stringify({
    sub: user.userId,
    role: "authenticated",
    email: user.email ?? undefined,
  });
  return sql().begin(async (tx) => {
    await tx`select set_config('request.jwt.claims', ${claims}, true),
                    set_config('request.jwt.claim.sub', ${user.userId}, true),
                    set_config('role', 'authenticated', true)`;
    return fn(tx);
  }) as Promise<T>;
}

export async function withServiceTx<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
  return sql().begin(async (tx) => fn(tx)) as Promise<T>;
}

export async function closeDb(): Promise<void> {
  if (g.__appSql) {
    const s = g.__appSql;
    g.__appSql = undefined;
    await s.end({ timeout: 5 });
  }
}

/** Format a JS number[] as a pgvector literal, zero-padding to the column width. */
export function toVectorLiteral(values: number[], width = 1536): string {
  if (values.length > width) throw new Error(`Embedding has ${values.length} dims; max is ${width}`);
  const out = new Array<string>(width);
  for (let i = 0; i < width; i++) {
    const v = i < values.length ? values[i] : 0;
    if (!Number.isFinite(v)) throw new Error("Embedding contains a non-finite value");
    out[i] = String(v);
  }
  return `[${out.join(",")}]`;
}

/**
 * Pass a value as a jsonb parameter. postgres.js serialises jsonb parameters itself,
 * so NEVER pass JSON.stringify(x) with a ::jsonb cast (that stores a JSON *string*).
 */
export function jsonb(value: unknown) {
  return sql().json(value as Parameters<Sql["json"]>[0]);
}
