import { toVectorLiteral, type Db } from "../db/client";
import { logger, errorInfo } from "../observability/logger";
import { embed, embeddingModelId } from "./registry";
import type { ChatSource } from "@/lib/types";

/**
 * Hybrid retrieval: pgvector cosine similarity + Postgres full-text search, fused with
 * Reciprocal Rank Fusion (RRF, k=60). Every query is filtered by tenant_id, and only
 * chunks of `ready`, non-deleted documents embedded with the *current* model are
 * eligible. If the embedding provider is down, retrieval degrades to full-text only.
 */

export interface RetrievedChunk {
  chunkId: string;
  documentId: string;
  title: string;
  content: string;
  page?: number;
  similarity: number | null;
  ftsRank: number | null;
  score: number;
}

export interface RetrievalResult {
  chunks: RetrievedChunk[];
  mode: "hybrid" | "fulltext" | "none";
  embeddingTokens: number;
}

const RRF_K = 60;

/**
 * Build an OR tsquery from free text. Only letter/number runs survive, so the result
 * is always valid tsquery syntax (no operators from user input reach Postgres).
 */
export function toOrTsQuery(text: string): string | null {
  const terms = Array.from(new Set(text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])).slice(0, 24);
  return terms.length ? terms.join(" | ") : null;
}

export function rrfFuse<T extends { id: string }>(lists: T[][], k = RRF_K): Map<string, number> {
  const scores = new Map<string, number>();
  for (const list of lists) {
    list.forEach((item, rank) => scores.set(item.id, (scores.get(item.id) ?? 0) + 1 / (k + rank + 1)));
  }
  return scores;
}

interface Row {
  id: string;
  document_id: string;
  title: string;
  content: string;
  metadata: { page?: number };
  similarity?: number;
  rank?: number;
}

export async function retrieve(
  db: Db,
  tenantId: string,
  query: string,
  opts: { topK: number; minSimilarity: number; candidates?: number },
): Promise<RetrievalResult> {
  const candidates = opts.candidates ?? Math.max(20, opts.topK * 4);
  let vectorRows: Row[] = [];
  let embeddingTokens = 0;
  let mode: RetrievalResult["mode"] = "fulltext";

  const model = embeddingModelId();
  if (model) {
    try {
      const res = await embed([query], "query");
      embeddingTokens = res.tokens;
      const vec = toVectorLiteral(res.vectors[0]);
      // Iterative HNSW scans (pgvector >= 0.8) keep recall high under the tenant filter.
      await db`set local hnsw.ef_search = 100`;
      await db`set local hnsw.iterative_scan = relaxed_order`;
      vectorRows = await db<Row[]>`
        select c.id, c.document_id, d.title, c.content, c.metadata,
               1 - (c.embedding <=> ${vec}::extensions.vector) as similarity
        from app.document_chunks c
        join app.documents d on d.id = c.document_id
        where c.tenant_id = ${tenantId}
          and c.embedding_model = ${model}
          and d.tenant_id = ${tenantId} and d.status = 'ready' and d.deleted_at is null
        order by c.embedding <=> ${vec}::extensions.vector
        limit ${candidates}`;
      mode = "hybrid";
    } catch (err) {
      logger.warn({ err: errorInfo(err) }, "vector_retrieval_failed_falling_back_to_fulltext");
    }
  }

  const tsQuery = toOrTsQuery(query);
  const ftsRows = tsQuery
    ? await db<Row[]>`
        select c.id, c.document_id, d.title, c.content, c.metadata,
               ts_rank_cd(c.fts, q) as rank
        from app.document_chunks c
        join app.documents d on d.id = c.document_id,
             to_tsquery('english', ${tsQuery}) q
        where c.tenant_id = ${tenantId}
          and d.tenant_id = ${tenantId} and d.status = 'ready' and d.deleted_at is null
          and c.fts @@ q
        order by rank desc
        limit ${candidates}`
    : [];

  // Drop weak vector matches before fusion so they cannot ride on RRF alone.
  const strongVector = vectorRows.filter((r) => (r.similarity ?? 0) >= opts.minSimilarity);
  const fused = rrfFuse([strongVector, ftsRows]);
  const byId = new Map<string, RetrievedChunk>();
  for (const r of [...strongVector, ...ftsRows]) {
    const existing = byId.get(r.id);
    byId.set(r.id, {
      chunkId: r.id,
      documentId: r.document_id,
      title: r.title,
      content: r.content,
      page: r.metadata?.page,
      similarity: r.similarity ?? existing?.similarity ?? null,
      ftsRank: r.rank ?? existing?.ftsRank ?? null,
      score: fused.get(r.id) ?? 0,
    });
  }
  const chunks = [...byId.values()].sort((a, b) => b.score - a.score).slice(0, opts.topK);
  return { chunks, mode: chunks.length ? mode : "none", embeddingTokens };
}

export function toChatSources(chunks: RetrievedChunk[]): ChatSource[] {
  return chunks.map((c, i) => ({
    index: i + 1,
    documentId: c.documentId,
    chunkId: c.chunkId,
    title: c.page ? `${c.title} (p. ${c.page})` : c.title,
    snippet: c.content.length > 320 ? `${c.content.slice(0, 317).trimEnd()}…` : c.content,
    score: Number((c.similarity ?? c.score).toFixed(3)),
  }));
}
