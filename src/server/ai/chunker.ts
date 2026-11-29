/**
 * Structure-aware text chunking for RAG.
 *
 * Splits on paragraph boundaries first, then sentences, then (as a last resort) hard
 * character boundaries, packing pieces up to `targetChars`. The tail of each chunk
 * (`overlapChars`) is carried into the next one so facts spanning a boundary remain
 * retrievable. Page numbers are preserved for source citations.
 */
export interface Section {
  text: string;
  page?: number;
}

export interface Chunk {
  index: number;
  content: string;
  tokenEstimate: number;
  metadata: { page?: number; pageEnd?: number };
}

export interface ChunkOptions {
  targetChars?: number;
  maxChars?: number;
  overlapChars?: number;
  minChars?: number;
}

export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export function normalizeText(s: string): string {
  return s
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function splitSentences(p: string): string[] {
  // Keeps the terminator with the sentence. Handles the Devanagari danda (।) too.
  const parts = p.match(/[^.!?।]+(?:[.!?।]+["')\]]*\s*|$)/g);
  return parts ? parts.map((s) => s.trim()).filter(Boolean) : [p];
}

function hardSplit(s: string, max: number): string[] {
  const out: string[] = [];
  let rest = s;
  while (rest.length > max) {
    let cut = rest.lastIndexOf(" ", max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) out.push(rest);
  return out;
}

interface Piece {
  text: string;
  page?: number;
}

export function toPieces(sections: Section[], maxChars: number): Piece[] {
  const out: Piece[] = [];
  for (const sec of sections) {
    const text = normalizeText(sec.text);
    if (!text) continue;
    for (const para of text.split(/\n\n+/)) {
      if (para.length <= maxChars) {
        out.push({ text: para, page: sec.page });
        continue;
      }
      for (const sentence of splitSentences(para)) {
        for (const part of sentence.length > maxChars ? hardSplit(sentence, maxChars) : [sentence]) {
          out.push({ text: part, page: sec.page });
        }
      }
    }
  }
  return out;
}

function overlapTail(buf: Piece[], overlap: number): Piece[] {
  if (overlap <= 0) return [];
  const tail: Piece[] = [];
  let len = 0;
  for (let i = buf.length - 1; i >= 0 && len < overlap; i--) {
    const p = buf[i];
    const room = overlap - len;
    let text = p.text.length > room ? p.text.slice(p.text.length - room) : p.text;
    // Start the overlap at a word boundary.
    if (text.length < p.text.length) text = text.replace(/^\S*\s+/, "");
    if (text) tail.unshift({ text, page: p.page });
    len += text.length;
  }
  return tail;
}

export function chunkSections(sections: Section[], opts: ChunkOptions = {}): Chunk[] {
  const target = opts.targetChars ?? 1000;
  const max = opts.maxChars ?? 1500;
  const overlap = Math.min(opts.overlapChars ?? 150, Math.floor(target / 2));
  const min = opts.minChars ?? 20;

  const chunks: Chunk[] = [];
  let buf: Piece[] = [];
  let len = 0;
  let fresh = false; // buffer holds content not yet emitted

  const emit = () => {
    const content = buf.map((p) => p.text).join("\n\n").trim();
    if (content.replace(/\s/g, "").length >= min) {
      const pages = buf.map((p) => p.page).filter((p): p is number => typeof p === "number");
      const first = pages.length ? Math.min(...pages) : undefined;
      const last = pages.length ? Math.max(...pages) : undefined;
      chunks.push({
        index: chunks.length,
        content,
        tokenEstimate: estimateTokens(content),
        metadata: first === undefined ? {} : last !== first ? { page: first, pageEnd: last } : { page: first },
      });
    }
  };

  for (const piece of toPieces(sections, max)) {
    if (fresh && len + piece.text.length > target) {
      emit();
      buf = overlapTail(buf, overlap);
      len = buf.reduce((s, p) => s + p.text.length + 2, 0);
      fresh = false;
    }
    buf.push(piece);
    len += piece.text.length + 2;
    fresh = true;
  }
  if (fresh) emit();
  return chunks;
}
