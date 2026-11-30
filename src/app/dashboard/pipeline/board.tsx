"use client";

import { useState } from "react";
import Link from "next/link";
import { useToast } from "@/components/ui/toast";
import { STATUS_COLORS } from "@/components/dashboard/lead-badges";
import { api, ApiError } from "@/lib/api-client";
import { cn, formatINR, timeAgo } from "@/lib/utils";
import { LEAD_STATUSES, LEAD_STATUS_LABELS, type Lead, type LeadStatus } from "@/lib/types";

export function PipelineBoard({ initial }: { initial: Record<LeadStatus, Lead[]> }) {
  const toast = useToast();
  const [cols, setCols] = useState(initial);
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<LeadStatus | null>(null);

  async function move(lead: Lead, to: LeadStatus) {
    if (lead.status === to) return;
    const before = cols;
    // Optimistic update; rolled back if the API call fails.
    setCols((c) => {
      const next = { ...c } as Record<LeadStatus, Lead[]>;
      next[lead.status] = c[lead.status].filter((l) => l.id !== lead.id);
      next[to] = [{ ...lead, status: to }, ...c[to]];
      return next;
    });
    try {
      await api(`/leads/${lead.id}`, { method: "PATCH", body: { status: to } });
    } catch (err) {
      setCols(before);
      toast(err instanceof ApiError ? err.message : "Could not move lead", "error");
    }
  }

  const findLead = (id: string) => LEAD_STATUSES.flatMap((s) => cols[s]).find((l) => l.id === id);

  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0">
      <div className="grid min-w-[1380px] grid-cols-6 gap-3">
        {LEAD_STATUSES.map((status) => {
          const leads = cols[status];
          const total = leads.reduce((s, l) => s + (l.dealValue ?? 0), 0);
          return (
            <section
              key={status}
              aria-label={LEAD_STATUS_LABELS[status]}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(status);
              }}
              onDragLeave={() => setOver((o) => (o === status ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const lead = dragId ? findLead(dragId) : undefined;
                if (lead) void move(lead, status);
                setDragId(null);
              }}
              className={cn("flex min-h-[60vh] flex-col rounded-xl border bg-slate-100/70 p-2 transition", over === status ? "border-brand-400 bg-brand-50" : "border-transparent")}
            >
              <header className="px-2 py-2">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: STATUS_COLORS[status] }} />
                  <h2 className="truncate text-sm font-semibold text-slate-800">{LEAD_STATUS_LABELS[status]}</h2>
                  <span className="ml-auto rounded-full bg-white px-2 text-xs text-slate-500">{leads.length}</span>
                </div>
                <p className="mt-0.5 h-4 pl-4.5 text-xs text-slate-500">{total > 0 ? formatINR(total) : ""}</p>
              </header>
              <ul className="flex flex-1 flex-col gap-2">
                {leads.map((lead) => (
                  <li
                    key={lead.id}
                    draggable
                    onDragStart={() => setDragId(lead.id)}
                    onDragEnd={() => setDragId(null)}
                    className={cn("rounded-lg border border-slate-200 bg-white p-3 shadow-sm", dragId === lead.id && "opacity-50")}
                  >
                    <Link href={`/dashboard/leads/${lead.id}`} className="block text-sm font-medium text-slate-900 hover:underline">
                      {lead.name}
                    </Link>
                    {lead.company && <p className="text-xs text-slate-500">{lead.company}</p>}
                    <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                      <span className="truncate">{lead.dealValue ? formatINR(lead.dealValue) : timeAgo(lead.lastActivityAt)}</span>
                      <select
                        value={lead.status}
                        onChange={(e) => move(lead, e.target.value as LeadStatus)}
                        className="max-w-[6.5rem] min-w-0 shrink rounded border border-slate-200 bg-white py-0.5 pl-1 pr-1 text-xs text-slate-600 focus:ring-1"
                        aria-label={`Move ${lead.name}`}
                      >
                        {LEAD_STATUSES.map((s) => (
                          <option key={s} value={s}>{LEAD_STATUS_LABELS[s]}</option>
                        ))}
                      </select>
                    </div>
                  </li>
                ))}
                {leads.length === 0 && <li className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-400">Drop leads here</li>}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
