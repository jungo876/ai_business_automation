import { createHash } from "node:crypto";
import type { EmbeddingKind, EmbeddingProvider, EmbeddingResult } from "../types";

/**
 * DEVELOPMENT / TEST ONLY embedding provider (rejected by env validation in staging and
 * production).
 *
 * Produces deterministic "hashed bag-of-words" vectors: each lower-cased token (plus
 * character trigrams for robustness to inflections) is hashed into one of `dims`
 * buckets with a signed weight, then L2-normalised. Cosine similarity therefore
 * reflects lexical overlap. It is a real (if simple) embedding — not a mock — which
 * lets the full retrieval pipeline run offline in CI without any API key. It has no
 * semantic understanding of synonyms and must not be used for real customers.
 */
const STOP = new Set(
  "a an and are as at be by for from has have i in is it its of on or that the this to was were will with you your we our can do does what how when where which who".split(
    " ",
  ),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

function bucket(feature: string, dims: number): { index: number; sign: number } {
  const h = createHash("md5").update(feature).digest();
  return { index: h.readUInt32LE(0) % dims, sign: h[4] & 1 ? 1 : -1 };
}

export function hashEmbed(text: string, dims: number): number[] {
  const v = new Array<number>(dims).fill(0);
  for (const tok of tokenize(text)) {
    const { index, sign } = bucket(`w:${tok}`, dims);
    v[index] += sign;
    if (tok.length >= 5) {
      for (let i = 0; i + 3 <= tok.length; i++) {
        const g = bucket(`g:${tok.slice(i, i + 3)}`, dims);
        v[g.index] += g.sign * 0.25;
      }
    }
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return norm > 0 ? v.map((x) => x / norm) : v;
}

export class LocalHashEmbeddings implements EmbeddingProvider {
  readonly name = "local_hash";
  readonly model = "local-hash-v1";
  constructor(readonly dimensions = 512) {}

  async embed(texts: string[], _kind: EmbeddingKind): Promise<EmbeddingResult> {
    void _kind;
    return {
      vectors: texts.map((t) => hashEmbed(t, this.dimensions)),
      tokens: texts.reduce((s, t) => s + Math.ceil(t.length / 4), 0),
      model: this.model,
    };
  }
}
