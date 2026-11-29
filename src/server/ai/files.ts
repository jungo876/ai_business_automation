import { createConnection } from "node:net";
import { env } from "../config/env";
import { logger, errorInfo } from "../observability/logger";

/**
 * Upload validation for knowledge-base documents.
 *
 * Defence in depth:
 *  1. Extension allow-list AND magic-byte check (the browser-supplied MIME type is
 *     never trusted on its own).
 *  2. Size limit (UPLOAD_MAX_BYTES).
 *  3. Content heuristics: PDFs containing JavaScript/launch actions and Office files
 *     containing VBA macros are rejected.
 *  4. Optional ClamAV scan (CLAMAV_HOST). With CLAMAV_REQUIRED=true, uploads are
 *     rejected when the scanner is unreachable (fail closed).
 */
export type SupportedKind = "pdf" | "docx" | "txt" | "md" | "csv";

export const ACCEPTED_EXTENSIONS: Record<string, SupportedKind> = {
  ".pdf": "pdf",
  ".docx": "docx",
  ".txt": "txt",
  ".md": "md",
  ".markdown": "md",
  ".csv": "csv",
};

export const MIME_BY_KIND: Record<SupportedKind, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/markdown",
  csv: "text/csv",
};

export class FileRejectedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileRejectedError";
  }
}

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "file";
  const cleaned = base
    .normalize("NFKC")
    .replace(/[^\p{L}\p{N}._ -]/gu, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, 200);
  return cleaned || "file";
}

function extOf(name: string): string {
  const m = /\.[A-Za-z0-9]+$/.exec(name);
  return m ? m[0].toLowerCase() : "";
}

function looksLikeText(buf: Buffer): boolean {
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  if (sample.includes(0)) return false;
  // Must decode as UTF-8 without replacement characters dominating.
  const s = sample.toString("utf8");
  const bad = (s.match(/�/g) ?? []).length;
  return bad <= Math.max(2, s.length * 0.01);
}

/** List entry names of a ZIP (DOCX) by scanning local file headers. */
function zipEntryNames(buf: Buffer): string[] {
  const names: string[] = [];
  let i = 0;
  while (i + 30 < buf.length && names.length < 2000) {
    if (buf.readUInt32LE(i) !== 0x04034b50) {
      i++;
      continue;
    }
    const nameLen = buf.readUInt16LE(i + 26);
    const extraLen = buf.readUInt16LE(i + 28);
    const compSize = buf.readUInt32LE(i + 18);
    names.push(buf.subarray(i + 30, i + 30 + nameLen).toString("utf8"));
    i += 30 + nameLen + extraLen + (compSize > 0 ? compSize : 0);
  }
  return names;
}

export interface ValidatedFile {
  kind: SupportedKind;
  mimeType: string;
  filename: string;
}

export function validateFile(filename: string, buf: Buffer): ValidatedFile {
  const max = env().UPLOAD_MAX_BYTES;
  if (buf.length === 0) throw new FileRejectedError("The file is empty");
  if (buf.length > max) throw new FileRejectedError(`File is larger than ${Math.round(max / 1024 / 1024)} MB`);

  const safeName = sanitizeFilename(filename);
  const kind = ACCEPTED_EXTENSIONS[extOf(safeName)];
  if (!kind) throw new FileRejectedError("Unsupported file type. Upload PDF, DOCX, TXT, MD or CSV files.");

  if (kind === "pdf") {
    if (buf.subarray(0, 1024).indexOf("%PDF-") === -1) throw new FileRejectedError("File is not a valid PDF");
    const head = buf.toString("latin1");
    if (/\/JavaScript|\/JS\s*[(<]|\/Launch|\/EmbeddedFile|\/XFA/.test(head)) {
      throw new FileRejectedError("PDF contains active content (scripts, launch actions or embedded files)");
    }
  } else if (kind === "docx") {
    if (buf.readUInt32LE(0) !== 0x04034b50) throw new FileRejectedError("File is not a valid DOCX document");
    const names = zipEntryNames(buf);
    if (!names.some((n) => n === "word/document.xml")) throw new FileRejectedError("File is not a valid DOCX document");
    if (names.some((n) => /vbaProject\.bin$/i.test(n) || /\.(exe|dll|bat|cmd|ps1|js|vbs)$/i.test(n))) {
      throw new FileRejectedError("Document contains macros or executable content");
    }
  } else if (!looksLikeText(buf)) {
    throw new FileRejectedError("File does not look like UTF-8 text");
  }

  return { kind, mimeType: MIME_BY_KIND[kind], filename: safeName };
}

/** ClamAV INSTREAM scan. Returns "clean", "infected:<name>", or "unavailable". */
export async function scanWithClamAv(buf: Buffer): Promise<string> {
  const e = env();
  if (!e.CLAMAV_HOST) return "skipped";
  return new Promise((resolve) => {
    const socket = createConnection({ host: e.CLAMAV_HOST, port: e.CLAMAV_PORT });
    let reply = "";
    const done = (v: string) => {
      socket.destroy();
      resolve(v);
    };
    socket.setTimeout(15_000, () => done("unavailable"));
    socket.on("error", (err) => {
      logger.warn({ err: errorInfo(err) }, "clamav_unavailable");
      done("unavailable");
    });
    socket.on("data", (d) => (reply += d.toString()));
    socket.on("end", () => {
      const r = reply.replace(/\0/g, "").trim();
      if (/OK$/.test(r)) done("clean");
      else if (/FOUND$/.test(r)) done(`infected:${r.replace(/^stream:\s*/, "").replace(/\s*FOUND$/, "")}`);
      else done("unavailable");
    });
    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      const chunkSize = 64 * 1024;
      for (let i = 0; i < buf.length; i += chunkSize) {
        const part = buf.subarray(i, i + chunkSize);
        const len = Buffer.alloc(4);
        len.writeUInt32BE(part.length, 0);
        socket.write(len);
        socket.write(part);
      }
      socket.write(Buffer.alloc(4));
    });
  });
}

export async function assertNotMalware(buf: Buffer): Promise<void> {
  const result = await scanWithClamAv(buf);
  if (result.startsWith("infected")) throw new FileRejectedError("File failed the malware scan");
  if (result === "unavailable" && env().CLAMAV_REQUIRED) {
    throw new FileRejectedError("Malware scanner is unavailable; please try again later");
  }
}
