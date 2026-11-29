import { toVectorLiteral, withServiceTx } from "../db/client";
import { PermanentJobError, type Job } from "../jobs/queue";
import { logger } from "../observability/logger";
import { storage } from "../storage";
import { chunkSections } from "./chunker";
import { extractSections } from "./extract";
import { FileRejectedError, validateFile } from "./files";
import { embed, embeddingModelId } from "./registry";
import { AiNotConfiguredError } from "./types";

/**
 * Background ingestion: download -> extract -> chunk -> embed -> index.
 * Idempotent: chunks for the document are replaced atomically, so a retried job
 * produces the same end state.
 */
export async function ingestDocument(job: Job): Promise<void> {
  const documentId = String(job.payload.documentId ?? "");
  const tenantId = job.tenant_id;
  if (!tenantId || !/^[0-9a-f-]{36}$/.test(documentId)) throw new PermanentJobError("Invalid ingest payload");

  const model = embeddingModelId();
  const doc = await withServiceTx(async (tx) => {
    const rows = await tx<
      { id: string; filename: string; storage_path: string; status: string; embedding_model: string | null; deleted_at: Date | null }[]
    >`
      select id, filename, storage_path, status, embedding_model, deleted_at from app.documents
      where tenant_id = ${tenantId} and id = ${documentId}`;
    const d = rows[0];
    if (!d || d.deleted_at) return null;
    if (d.status === "ready" && d.embedding_model === model && !job.payload.force) return null;
    await tx`update app.documents set status = 'processing', error = null where id = ${documentId}`;
    return d;
  });
  if (!doc) return;

  const fail = async (message: string) => {
    await withServiceTx((tx) => tx`
      update app.documents set status = 'failed', error = ${message.slice(0, 500)}
      where tenant_id = ${tenantId} and id = ${documentId}`);
  };

  try {
    if (!model) throw new AiNotConfiguredError("Embedding provider");
    const buf = await storage().get(doc.storage_path);
    const { kind } = validateFile(doc.filename, buf);
    const sections = await extractSections(kind, buf);
    const chunks = chunkSections(sections);
    if (chunks.length === 0) {
      throw new PermanentJobError("No readable text was found. Scanned PDFs need OCR before upload.");
    }
    if (chunks.length > 5000) throw new PermanentJobError("Document is too large (more than 5000 chunks)");

    const { vectors, tokens, provider } = await embed(
      chunks.map((c) => c.content),
      "document",
    );

    await withServiceTx(async (tx) => {
      // The document may have been deleted while we were embedding.
      const still = await tx`select 1 from app.documents where id = ${documentId} and deleted_at is null for update`;
      if (!still.length) return;
      await tx`delete from app.document_chunks where tenant_id = ${tenantId} and document_id = ${documentId}`;
      const rows = chunks.map((c, i) => ({
        tenant_id: tenantId,
        document_id: documentId,
        chunk_index: c.index,
        content: c.content,
        token_count: c.tokenEstimate,
        embedding: toVectorLiteral(vectors[i]),
        embedding_model: model,
        metadata: c.metadata,
      }));
      for (let i = 0; i < rows.length; i += 200) {
        const batch = rows.slice(i, i + 200);
        await tx`insert into app.document_chunks ${tx(batch, "tenant_id", "document_id", "chunk_index", "content", "token_count", "embedding", "embedding_model", "metadata")}`;
      }
      await tx`
        update app.documents
           set status = 'ready', error = null, chunk_count = ${chunks.length},
               token_count = ${chunks.reduce((s, c) => s + c.tokenEstimate, 0)}, embedding_model = ${model}
         where id = ${documentId}`;
      await tx`
        insert into app.ai_usage (tenant_id, kind, provider, model, prompt_tokens, success)
        values (${tenantId}, 'embedding', ${provider}, ${model}, ${tokens}, true)`;
      await tx`
        insert into app.usage_counters (tenant_id, period, metric, value)
        values (${tenantId}, to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM'), 'embedding_tokens', ${tokens})
        on conflict (tenant_id, period, metric) do update set value = app.usage_counters.value + excluded.value`;
    });
    logger.info({ documentId, chunks: chunks.length, tokens }, "document_ingested");
  } catch (err) {
    const permanent = err instanceof PermanentJobError || err instanceof FileRejectedError || err instanceof AiNotConfiguredError;
    const finalAttempt = job.attempts >= job.max_attempts;
    if (permanent || finalAttempt) {
      await fail(
        permanent
          ? (err as Error).message
          : "Processing failed after several attempts. Use 'Retry' or contact support.",
      );
      if (permanent) throw new PermanentJobError((err as Error).message);
    } else {
      await withServiceTx((tx) => tx`
        update app.documents set status = 'pending', error = ${"Retrying: " + (err as Error).message.slice(0, 200)}
        where tenant_id = ${tenantId} and id = ${documentId}`);
    }
    throw err;
  }
}
