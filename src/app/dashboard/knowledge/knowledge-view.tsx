"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { BookOpen, FileText, RefreshCw, Trash2, UploadCloud } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge, EmptyState, Notice } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";
import { cn, formatBytes, formatNumber, timeAgo } from "@/lib/utils";
import type { DocumentInfo } from "@/lib/types";

const ACCEPT = ".pdf,.docx,.txt,.md,.markdown,.csv";
const STATUS: Record<DocumentInfo["status"], { tone: "gray" | "amber" | "green" | "red"; label: string }> = {
  pending: { tone: "gray", label: "Queued" },
  processing: { tone: "amber", label: "Processing" },
  ready: { tone: "green", label: "Ready" },
  failed: { tone: "red", label: "Failed" },
};

export function KnowledgeView({
  initial,
  canManage,
  maxBytes,
  embeddingsConfigured,
  limits,
}: {
  initial: DocumentInfo[];
  canManage: boolean;
  maxBytes: number;
  embeddingsConfigured: boolean;
  limits: { documents: number | null; storageMb: number | null };
}) {
  const toast = useToast();
  const [docs, setDocs] = useState(initial);
  const [uploading, setUploading] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const inFlight = docs.some((d) => d.status === "pending" || d.status === "processing");
  useEffect(() => {
    if (!inFlight) return;
    const t = setInterval(async () => {
      try {
        const res = await api<{ items: DocumentInfo[] }>("/documents");
        setDocs(res.items);
      } catch {
        /* keep polling */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [inFlight]);

  async function upload(files: FileList | File[]) {
    for (const file of Array.from(files)) {
      if (file.size > maxBytes) {
        toast(`${file.name} is larger than ${formatBytes(maxBytes)}`, "error");
        continue;
      }
      if (!/\.(pdf|docx|txt|md|markdown|csv)$/i.test(file.name)) {
        toast(`${file.name}: unsupported type. Use PDF, DOCX, TXT, MD or CSV.`, "error");
        continue;
      }
      setUploading((u) => [...u, file.name]);
      try {
        const fd = new FormData();
        fd.append("file", file);
        const doc = await api<DocumentInfo>("/documents", { body: fd });
        setDocs((d) => [doc, ...d]);
        toast(`${file.name} uploaded — processing…`);
      } catch (err) {
        toast(`${file.name}: ${err instanceof ApiError ? err.message : "upload failed"}`, "error");
      } finally {
        setUploading((u) => u.filter((n) => n !== file.name));
      }
    }
  }

  async function remove(doc: DocumentInfo) {
    if (!window.confirm(`Delete "${doc.title}"? The assistant will stop using it immediately.`)) return;
    try {
      await api(`/documents/${doc.id}`, { method: "DELETE" });
      setDocs((d) => d.filter((x) => x.id !== doc.id));
      toast("Document deleted");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not delete", "error");
    }
  }

  async function retry(doc: DocumentInfo) {
    try {
      await api(`/documents/${doc.id}/reprocess`, { body: {} });
      setDocs((d) => d.map((x) => (x.id === doc.id ? { ...x, status: "pending", error: null } : x)));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not retry", "error");
    }
  }

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (canManage && e.dataTransfer.files.length) void upload(e.dataTransfer.files);
  };

  const totalBytes = docs.reduce((s, d) => s + d.sizeBytes, 0);

  return (
    <div className="space-y-6">
      {!embeddingsConfigured && (
        <Notice tone="amber">
          No embedding provider is configured on the server. Uploads will be stored but cannot be processed until <code>EMBEDDING_PROVIDER</code> is set.
        </Notice>
      )}

      {canManage ? (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            "flex flex-col items-center justify-center rounded-2xl border-2 border-dashed px-6 py-10 text-center transition",
            dragging ? "border-brand-400 bg-brand-50" : "border-slate-300 bg-white",
          )}
        >
          <UploadCloud className="h-10 w-10 text-brand-500" aria-hidden />
          <p className="mt-3 text-sm font-medium text-slate-900">Drag & drop files here, or</p>
          <Button className="mt-3" onClick={() => inputRef.current?.click()} loading={uploading.length > 0}>
            Choose files
          </Button>
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT}
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void upload(e.target.files);
              e.target.value = "";
            }}
          />
          <p className="mt-3 text-xs text-slate-500">
            PDF, DOCX, TXT, Markdown or CSV · up to {formatBytes(maxBytes)} each. Scanned PDFs need OCR first. Files are scanned and validated.
          </p>
          {uploading.length > 0 && <p className="mt-2 text-xs text-brand-700">Uploading {uploading.join(", ")}…</p>}
        </div>
      ) : (
        <Notice tone="blue">Only business owners and admins can add or remove documents.</Notice>
      )}

      <Card>
        <CardHeader
          title="Documents"
          description={`${docs.length}${limits.documents != null ? ` of ${limits.documents}` : ""} documents · ${formatBytes(totalBytes)}${limits.storageMb != null ? ` of ${formatNumber(limits.storageMb)} MB` : ""}`}
        />
        {docs.length === 0 ? (
          <EmptyState
            icon={<BookOpen className="h-6 w-6" />}
            title="No documents yet"
            description="Start with your FAQ, price list, service menu, timings and refund/cancellation policy."
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {docs.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center gap-4 px-5 py-3">
                <FileText className="h-5 w-5 shrink-0 text-slate-400" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-slate-900">{d.title}</p>
                  <p className="text-xs text-slate-500">
                    {formatBytes(d.sizeBytes)} · uploaded {timeAgo(d.createdAt)}
                    {d.status === "ready" && ` · ${d.chunkCount} sections indexed`}
                  </p>
                  {d.error && <p className={cn("mt-1 text-xs", d.status === "failed" ? "text-red-600" : "text-amber-700")}>{d.error}</p>}
                </div>
                <Badge tone={STATUS[d.status].tone}>{STATUS[d.status].label}</Badge>
                {canManage && (
                  <div className="flex gap-1">
                    {(d.status === "failed" || d.status === "ready") && (
                      <button onClick={() => retry(d)} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Reprocess ${d.title}`} title="Reprocess">
                        <RefreshCw className="h-4 w-4" />
                      </button>
                    )}
                    <button onClick={() => remove(d)} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${d.title}`} title="Delete">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
