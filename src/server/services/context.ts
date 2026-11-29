import type { PlanLimits, TenantRole } from "@/lib/types";
import type { DbUser } from "../db/client";
import { forbidden, quotaExceeded } from "../http/errors";
import type { Db } from "../db/client";

/** The authenticated actor a service call is made on behalf of. */
export interface Actor {
  user: DbUser & { email: string | null };
  tenantId: string;
  role: TenantRole;
  limits: PlanLimits;
  ipHash?: string;
}

export function actorFrom(
  auth: { user: DbUser & { email: string | null }; tenant: { id: string; limits: PlanLimits }; role: TenantRole },
  ipHash?: string,
): Actor {
  return { user: auth.user, tenantId: auth.tenant.id, role: auth.role, limits: auth.tenant.limits, ipHash };
}

export function assertCanManage(actor: Actor): void {
  if (actor.role !== "owner" && actor.role !== "admin") {
    throw forbidden("Only business owners and admins can do this");
  }
}

export type QuotaMetric = "ai_messages" | "leads" | "embedding_tokens" | "emails" | "whatsapp";

/** Consume plan quota atomically; throws 402 when the monthly limit is reached. */
export async function consumeQuota(
  db: Db,
  tenantId: string,
  metric: QuotaMetric,
  amount: number,
  limit: number | null | undefined,
  message: string,
): Promise<number> {
  const [row] = await db<{ v: string }[]>`
    select app.consume_quota(${tenantId}, ${metric}, ${amount}, ${limit ?? null})::text as v`;
  const value = Number(row?.v ?? -1);
  if (value < 0) throw quotaExceeded(message);
  return value;
}

// Cursor helpers for keyset pagination on (created_at desc, id desc).
export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ c: createdAt.toISOString(), i: id })).toString("base64url");
}

export function decodeCursor(cursor: string | undefined | null): { createdAt: string; id: string } | null {
  if (!cursor) return null;
  try {
    const v = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as { c?: string; i?: string };
    if (typeof v.c !== "string" || typeof v.i !== "string") return null;
    if (Number.isNaN(Date.parse(v.c)) || !/^[0-9a-f-]{36}$/i.test(v.i)) return null;
    return { createdAt: v.c, id: v.i };
  } catch {
    return null;
  }
}
