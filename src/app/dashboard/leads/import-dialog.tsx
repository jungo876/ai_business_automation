"use client";

import { useState } from "react";
import { Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { FormError } from "@/components/ui/form";
import { Notice } from "@/components/ui/feedback";
import { ApiError } from "@/lib/api-client";
import type { ApiErrorBody } from "@/lib/types";

interface Result {
  imported: number;
  skippedDuplicates: number;
  errors: Array<{ row: number; message: string }>;
  totalRows: number;
}

const SAMPLE = "Name,Phone,Email,Company,Status,Deal value,Tags,Notes\nPriya Sharma,98765 43210,priya@example.com,,new,15000,vip,Wants a quote\n";

export function ImportLeadsButton() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  async function upload(file: File) {
    setBusy(true);
    setError(null);
    setResult(null);
    try {
      if (file.size > 2 * 1024 * 1024) throw new ApiError(413, "too_large", "The file must be 2 MB or smaller");
      const res = await fetch("/api/v1/leads/import", {
        method: "POST",
        headers: { "content-type": "text/csv" },
        body: await file.text(),
        credentials: "same-origin",
      });
      const data = (await res.json().catch(() => null)) as (Result & ApiErrorBody) | null;
      if (!res.ok) throw new ApiError(res.status, data?.error?.code ?? "error", data?.error?.message ?? "Import failed");
      setResult(data as Result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Import failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        <Upload className="h-4 w-4" aria-hidden /> Import CSV
      </Button>
      <Dialog
        open={open}
        onClose={() => {
          setOpen(false);
          if (result?.imported) window.location.reload();
        }}
        title="Import leads from CSV"
        description="Excel or Google Sheets → Download as CSV. Needs a Name column and an Email or Phone column."
      >
        <div className="space-y-4">
          <FormError message={error} />
          <label className="flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 px-6 py-8 text-center hover:border-brand-400">
            <Upload className="h-8 w-8 text-brand-500" aria-hidden />
            <span className="mt-2 text-sm font-medium text-slate-800">{busy ? "Importing…" : "Choose a .csv file"}</span>
            <span className="mt-1 text-xs text-slate-500">Up to 5,000 rows · duplicates (same email or phone) are skipped</span>
            <input
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              disabled={busy}
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload(f);
                e.target.value = "";
              }}
            />
          </label>
          {result && (
            <Notice tone={result.errors.length ? "amber" : "green"}>
              <p className="font-medium">
                Imported {result.imported} of {result.totalRows} rows. {result.skippedDuplicates > 0 && `${result.skippedDuplicates} duplicates skipped. `}
                {result.errors.length > 0 && `${result.errors.length} rows had problems:`}
              </p>
              {result.errors.length > 0 && (
                <ul className="mt-2 max-h-40 list-disc overflow-y-auto pl-5 text-xs">
                  {result.errors.map((e) => (
                    <li key={e.row}>Row {e.row}: {e.message}</li>
                  ))}
                </ul>
              )}
            </Notice>
          )}
          <p className="text-xs text-slate-500">
            Recognised columns: Name, Phone/Mobile, Email, Company, Status, Source, Deal value, Tags (separated by ;), Notes.{" "}
            <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(SAMPLE)}`} download="leads-template.csv" className="font-medium text-brand-700 underline">
              Download a template
            </a>
            . Imported leads do not trigger follow-up automations.
          </p>
        </div>
      </Dialog>
    </>
  );
}
