"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { EmptyState, ErrorState, Skeleton } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { LeadForm, type MemberOption } from "@/components/dashboard/lead-form";
import { SourceBadge, StatusBadge } from "@/components/dashboard/lead-badges";
import { api, ApiError } from "@/lib/api-client";
import { formatINR, timeAgo } from "@/lib/utils";
import { LEAD_SOURCES, LEAD_SOURCE_LABELS, LEAD_STATUSES, LEAD_STATUS_LABELS, type Lead, type Page } from "@/lib/types";

export function LeadsTable({ initial, members, openNew }: { initial: Page<Lead>; members: MemberOption[]; openNew: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [items, setItems] = useState(initial.items);
  const [cursor, setCursor] = useState(initial.nextCursor);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(openNew);
  const [reload, setReload] = useState(0);
  const first = useRef(true);

  const buildQuery = useCallback(
    (c?: string | null) => {
      const p = new URLSearchParams({ limit: "25" });
      if (q.trim()) p.set("q", q.trim());
      if (status) p.set("status", status);
      if (source) p.set("source", source);
      if (c) p.set("cursor", c);
      return `/leads?${p.toString()}`;
    },
    [q, status, source],
  );

  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const page = await api<Page<Lead>>(buildQuery(), { signal: ctrl.signal });
        setItems(page.items);
        setCursor(page.nextCursor);
      } catch (err) {
        if ((err as Error).name !== "AbortError") setError(err instanceof ApiError ? err.message : "Could not load leads");
      } finally {
        setLoading(false);
      }
    }, 300);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [buildQuery, reload]);

  async function loadMore() {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await api<Page<Lead>>(buildQuery(cursor));
      setItems((prev) => [...prev, ...page.items]);
      setCursor(page.nextCursor);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not load more", "error");
    } finally {
      setLoadingMore(false);
    }
  }

  const filtered = q || status || source;

  return (
    <>
      <Card>
        <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden />
            <Input
              placeholder="Search name, email, phone or company"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="pl-9"
              aria-label="Search leads"
            />
          </div>
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="sm:w-40" aria-label="Filter by status">
            <option value="">All statuses</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>{LEAD_STATUS_LABELS[s]}</option>
            ))}
          </Select>
          <Select value={source} onChange={(e) => setSource(e.target.value)} className="sm:w-40" aria-label="Filter by source">
            <option value="">All sources</option>
            {LEAD_SOURCES.map((s) => (
              <option key={s} value={s}>{LEAD_SOURCE_LABELS[s]}</option>
            ))}
          </Select>
          <Button onClick={() => setCreating(true)}>
            <Plus className="h-4 w-4" aria-hidden /> Add lead
          </Button>
        </div>

        {error ? (
          <ErrorState message={error} action={<Button variant="outline" onClick={() => setReload((n) => n + 1)}>Retry</Button>} />
        ) : loading ? (
          <div className="space-y-2 p-4">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Users className="h-6 w-6" />}
            title={filtered ? "No leads match your filters" : "No leads yet"}
            description={filtered ? "Try a different search or clear the filters." : "Add one manually, or put the chat widget on your website to start capturing enquiries."}
            action={!filtered && <Button onClick={() => setCreating(true)}>Add your first lead</Button>}
          />
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="min-w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                  <tr>
                    <th scope="col" className="px-4 py-3">Lead</th>
                    <th scope="col" className="px-4 py-3">Status</th>
                    <th scope="col" className="px-4 py-3">Source</th>
                    <th scope="col" className="px-4 py-3">Value</th>
                    <th scope="col" className="px-4 py-3">Assigned</th>
                    <th scope="col" className="px-4 py-3">Last activity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((l) => (
                    <tr key={l.id} className="cursor-pointer hover:bg-slate-50" onClick={() => router.push(`/dashboard/leads/${l.id}`)}>
                      <td className="px-4 py-3">
                        <Link href={`/dashboard/leads/${l.id}`} className="font-medium text-slate-900 hover:underline" onClick={(e) => e.stopPropagation()}>
                          {l.name}
                        </Link>
                        <p className="text-xs text-slate-500">{[l.email, l.phone].filter(Boolean).join(" · ")}</p>
                      </td>
                      <td className="px-4 py-3"><StatusBadge status={l.status} /></td>
                      <td className="px-4 py-3"><SourceBadge source={l.source} /></td>
                      <td className="px-4 py-3 text-slate-700">{formatINR(l.dealValue)}</td>
                      <td className="px-4 py-3 text-slate-600">{l.assigneeName ?? "—"}</td>
                      <td className="px-4 py-3 text-slate-500">{timeAgo(l.lastActivityAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {/* Mobile cards */}
            <ul className="divide-y divide-slate-100 md:hidden">
              {items.map((l) => (
                <li key={l.id}>
                  <Link href={`/dashboard/leads/${l.id}`} className="block px-4 py-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-900">{l.name}</span>
                      <StatusBadge status={l.status} />
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{[l.phone, l.email].filter(Boolean).join(" · ")}</p>
                    <p className="mt-1 text-xs text-slate-400">{timeAgo(l.lastActivityAt)}</p>
                  </Link>
                </li>
              ))}
            </ul>
            {cursor && (
              <div className="border-t border-slate-100 p-3 text-center">
                <Button variant="ghost" onClick={loadMore} loading={loadingMore}>Load more</Button>
              </div>
            )}
          </>
        )}
      </Card>

      <Dialog open={creating} onClose={() => setCreating(false)} title="Add lead" size="lg">
        <LeadForm
          members={members}
          onCancel={() => setCreating(false)}
          onSaved={(lead) => {
            setCreating(false);
            setItems((prev) => [lead, ...prev.filter((p) => p.id !== lead.id)]);
            toast("Lead added");
          }}
        />
      </Dialog>
    </>
  );
}
