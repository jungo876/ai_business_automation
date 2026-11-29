import { createHash, randomUUID } from "node:crypto";
import { withServiceTx, withUserTx } from "../db/client";
import { badRequest, conflict, notFound, payloadTooLarge, quotaExceeded } from "../http/errors";
import { enqueueJob } from "../jobs/queue";
import { logger, errorInfo } from "../observability/logger";
import { storage } from "../storage";
import { FileRejectedError, assertNotMalware, validateFile } from "../ai/files";
import { audit } from "./audit";
import { assertCanManage, type Actor } from "./context";
import type { DocumentInfo } from "@/lib/types";

interface DocRow {
  id: string;
  title: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  status: DocumentInfo["status"];
  error: string | null;
  chunk_count: number;
  token_count: number;
  created_at: Date;
}

const mapDoc = (r: DocRow): DocumentInfo => ({
  id: r.id,
  title: r.title,
  filename: r.filename,
  mimeType: r.mime_type,
  sizeBytes: r.size_bytes,
  status: r.status,
  error: r.error,
  chunkCount: r.chunk_count,
  tokenCount: r.token_count,
  createdAt: r.created_at.toISOString(),
});

export async function listDocuments(actor: Actor): Promise<DocumentInfo[]> {
  const rows = await withUserTx(actor.user, (tx) => tx<DocRow[]>`
    select id, title, filename, mime_type, size_bytes, status, error, chunk_count, token_count, created_at
    from app.documents where tenant_id = ${actor.tenantId} and deleted_at is null
    order by created_at desc limit 500`);
  return rows.map(mapDoc);
}

export async function uploadDocument(
  actor: Actor,
  file: { name: string; data: Buffer },
  title?: string,
): Promise<DocumentInfo> {
  assertCanManage(actor);
  let validated;
  try {
    validated = validateFile(file.name, file.data);
    await assertNotMalware(file.data);
  } catch (err) {
    if (err instanceof FileRejectedError) {
      if (/larger than/.test(err.message)) throw payloadTooLarge(err.message);
      throw badRequest(err.message);
    }
    throw err;
  }
  const sha256 = createHash("sha256").update(file.data).digest("hex");

  // Plan limits: document count and total storage.
  const [usage] = await withUserTx(actor.user, (tx) => tx<{ count: number; bytes: string }[]>`
    select count(*)::int as count, coalesce(sum(size_bytes), 0)::text as bytes
    from app.documents where tenant_id = ${actor.tenantId} and deleted_at is null`);
  if (actor.limits.documents != null && usage.count >= actor.limits.documents) {
    throw quotaExceeded("Your plan's document limit has been reached. Delete a document or upgrade.");
  }
  if (actor.limits.storage_mb != null && Number(usage.bytes) + file.data.length > actor.limits.storage_mb * 1024 * 1024) {
    throw quotaExceeded("Your plan's storage limit has been reached.");
  }

  const docId = randomUUID();
  const storagePath = `${actor.tenantId}/${docId}/${validated.filename}`;
  // Upload before inserting the row; if the insert fails we remove the orphan object.
  await storage().put(storagePath, file.data, validated.mimeType);

  try {
    return await withUserTx(actor.user, async (tx) => {
      const dup = await tx`select id from app.documents
        where tenant_id = ${actor.tenantId} and sha256 = ${sha256} and deleted_at is null`;
      if (dup.length) throw conflict("This file has already been uploaded");
      const [row] = await tx<DocRow[]>`
        insert into app.documents (id, tenant_id, title, filename, mime_type, size_bytes, sha256, storage_path, uploaded_by)
        values (${docId}, ${actor.tenantId}, ${(title?.trim() || validated.filename).slice(0, 200)}, ${validated.filename},
                ${validated.mimeType}, ${file.data.length}, ${sha256}, ${storagePath}, ${actor.user.userId})
        returning id, title, filename, mime_type, size_bytes, status, error, chunk_count, token_count, created_at`;
      await enqueueJob(tx, {
        tenantId: actor.tenantId,
        type: "document.ingest",
        payload: { documentId: docId },
        idempotencyKey: `ingest:${docId}:${sha256.slice(0, 16)}`,
        maxAttempts: 4,
        priority: 50,
      });
      await audit(tx, {
        tenantId: actor.tenantId,
        actorUserId: actor.user.userId,
        actorType: "user",
        action: "document.upload",
        entityType: "document",
        entityId: docId,
        ipHash: actor.ipHash,
        metadata: { sizeBytes: file.data.length, mimeType: validated.mimeType },
      });
      return mapDoc(row);
    });
  } catch (err) {
    await storage()
      .remove(storagePath)
      .catch((e) => logger.warn({ err: errorInfo(e) }, "orphan_object_cleanup_failed"));
    throw err;
  }
}

export async function deleteDocument(actor: Actor, id: string): Promise<void> {
  assertCanManage(actor);
  const path = await withUserTx(actor.user, async (tx) => {
    const rows = await tx<{ storage_path: string }[]>`
      update app.documents set deleted_at = now()
      where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null
      returning storage_path`;
    if (!rows.length) throw notFound("Document");
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "document.delete",
      entityType: "document",
      entityId: id,
      ipHash: actor.ipHash,
    });
    return rows[0].storage_path;
  });
  // Chunks are removed immediately so the content stops being retrievable; the object
  // itself is purged right away too (soft-deleted row is kept for the audit trail).
  await withServiceTx((tx) => tx`delete from app.document_chunks where tenant_id = ${actor.tenantId} and document_id = ${id}`);
  await storage()
    .remove(path)
    .catch((e) => logger.warn({ err: errorInfo(e), documentId: id }, "document_object_delete_failed"));
}

export async function reprocessDocument(actor: Actor, id: string): Promise<void> {
  assertCanManage(actor);
  await withUserTx(actor.user, async (tx) => {
    const rows = await tx`
      update app.documents set status = 'pending', error = null
      where tenant_id = ${actor.tenantId} and id = ${id} and deleted_at is null and status in ('failed', 'ready')
      returning id`;
    if (!rows.length) throw notFound("Document");
    await enqueueJob(tx, {
      tenantId: actor.tenantId,
      type: "document.ingest",
      payload: { documentId: id, force: true },
      maxAttempts: 4,
      priority: 50,
    });
  });
}
