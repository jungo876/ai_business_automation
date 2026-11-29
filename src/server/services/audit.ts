import type { Db } from "../db/client";
import { getContext } from "../observability/context";
import { jsonb } from "@/server/db/client";

export interface AuditEntry {
  tenantId: string | null;
  actorUserId: string | null;
  actorType: "user" | "system" | "public" | "platform_admin";
  action: string;
  entityType?: string;
  entityId?: string;
  ipHash?: string;
  metadata?: Record<string, unknown>;
}

/**
 * Append an audit record in the caller's transaction (so it commits atomically with
 * the change it describes). Metadata must never contain secrets or message bodies.
 */
export async function audit(db: Db, e: AuditEntry): Promise<void> {
  const ctx = getContext();
  await db`
    insert into app.audit_logs
      (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id, ip_hash, request_id, metadata)
    values (${e.tenantId}, ${e.actorUserId}, ${e.actorType}, ${e.action}, ${e.entityType ?? null},
            ${e.entityId ?? null}, ${e.ipHash ?? null}, ${ctx?.requestId ?? null},
            ${jsonb(e.metadata ?? {})})`;
}
