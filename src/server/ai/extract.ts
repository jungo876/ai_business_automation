import type { Section } from "./chunker";
import type { SupportedKind } from "./files";

/**
 * Extract plain text from an uploaded document. Runs in the background worker (never
 * in the request path) because large PDFs can take seconds to parse.
 */
export async function extractSections(kind: SupportedKind, buf: Buffer): Promise<Section[]> {
  switch (kind) {
    case "pdf": {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(buf));
      const { text } = await extractText(pdf, { mergePages: false });
      const pages = Array.isArray(text) ? text : [text];
      return pages.map((t, i) => ({ text: t, page: i + 1 }));
    }
    case "docx": {
      const mammoth = await import("mammoth");
      const { value } = await mammoth.extractRawText({ buffer: buf });
      return [{ text: value }];
    }
    case "csv": {
      // Keep rows intact so each chunk contains whole records with the header context.
      const text = buf.toString("utf8");
      const lines = text.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length === 0) return [];
      const header = lines[0];
      const out: Section[] = [];
      for (let i = 1; i < lines.length; i += 20) {
        out.push({ text: [header, ...lines.slice(i, i + 20)].join("\n") });
      }
      return out.length ? out : [{ text: header }];
    }
    case "md":
    case "txt":
    default:
      return [{ text: buf.toString("utf8").replace(/^﻿/, "") }];
  }
}
