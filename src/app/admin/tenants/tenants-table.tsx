"use client";

import { useMemo, useState } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/feedback";
import { Input, Select } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";
import { formatDate, formatNumber } from "@/lib/utils";

interface T {
  id: string;
  name: string;
  slug: string;
  planId: string;
  status: string;
  trialEndsAt: string | null;
  createdAt: string;
  members: number;
  leadsThisMonth: number;
  aiThisMonth: number;
  ownerEmail: string | null;
}

const STATUSES = ["trial", "active", "past_due", "suspended", "cancelled"];
const TONE: Record<string, "amber" | "green" | "red" | "gray"> = { trial: "amber", active: "green", past_due: "red", suspended: "red", cancelled: "gray" };

export function TenantsTable({ tenants: initial, plans }: { tenants: T[]; plans: { id: string; name: string }[] }) {
  const toast = useToast();
  const [tenants, setTenants] = useState(initial);
  const [q, setQ] = useState("");
  const shown = useMemo(
    () => tenants.filter((t) => !q || `${t.name} ${t.slug} ${t.ownerEmail ?? ""}`.toLowerCase().includes(q.toLowerCase())),
    [tenants, q],
  );

  async function update(t: T, patch: { planId?: string; status?: string }) {
    if (patch.status === "suspended" && !window.confirm(`Suspend ${t.name}? Their team loses access and the widget stops.`)) return;
    try {
      await api(`/admin/tenants/${t.id}`, { method: "PATCH", body: patch });
      setTenants((x) => x.map((y) => (y.id === t.id ? { ...y, ...patch } : y)));
      toast("Business updated");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Update failed", "error");
    }
  }

  return (
    <Card>
      <div className="border-b border-slate-100 p-4">
        <Input placeholder="Search by name, slug or owner email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search businesses" />
      </div>
      <div className="overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Business</th>
              <th className="px-4 py-3">Plan</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">This month</th>
              <th className="px-4 py-3">Created</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {shown.map((t) => (
              <tr key={t.id}>
                <td className="px-4 py-3">
                  <p className="font-medium">{t.name}</p>
                  <p className="text-xs text-slate-500">{t.ownerEmail ?? "—"} · {t.members} member{t.members === 1 ? "" : "s"}</p>
                </td>
                <td className="px-4 py-3">
                  <Select value={t.planId} onChange={(e) => update(t, { planId: e.target.value })} className="h-8 w-32" aria-label={`Plan for ${t.name}`}>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>{p.name}</option>
                    ))}
                  </Select>
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Badge tone={TONE[t.status] ?? "gray"}>{t.status}</Badge>
                    <Select value={t.status} onChange={(e) => update(t, { status: e.target.value })} className="h-8 w-32" aria-label={`Status for ${t.name}`}>
                      {STATUSES.map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </Select>
                  </div>
                  {t.status === "trial" && t.trialEndsAt && <p className="mt-1 text-xs text-slate-500">ends {formatDate(t.trialEndsAt)}</p>}
                </td>
                <td className="px-4 py-3 text-xs text-slate-600">{formatNumber(t.leadsThisMonth)} leads · {formatNumber(t.aiThisMonth)} AI</td>
                <td className="px-4 py-3 text-xs text-slate-500">{formatDate(t.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
