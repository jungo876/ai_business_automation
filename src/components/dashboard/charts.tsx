"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { STATUS_COLORS } from "./lead-badges";
import { LEAD_SOURCE_LABELS, LEAD_STATUS_LABELS, type LeadSource, type LeadStatus } from "@/lib/types";

export function LeadsTrendChart({ data }: { data: Array<{ day: string; leads: number; won: number }> }) {
  const rows = data.map((d) => ({ ...d, label: new Date(d.day).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) }));
  return (
    <div className="h-72 w-full" role="img" aria-label="Leads per day">
      <ResponsiveContainer>
        <AreaChart data={rows} margin={{ left: -20, right: 8, top: 10 }}>
          <defs>
            <linearGradient id="leadsFill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#6366f1" stopOpacity={0.3} />
              <stop offset="100%" stopColor="#6366f1" stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
          <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} interval="preserveStartEnd" minTickGap={24} />
          <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} tickLine={false} axisLine={false} />
          <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }} />
          <Area type="monotone" dataKey="leads" name="New leads" stroke="#6366f1" strokeWidth={2} fill="url(#leadsFill)" />
          <Area type="monotone" dataKey="won" name="Won" stroke="#10b981" strokeWidth={2} fill="transparent" />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function StatusPieChart({ data }: { data: Array<{ status: LeadStatus; count: number }> }) {
  const rows = data.filter((d) => d.count > 0).map((d) => ({ ...d, name: LEAD_STATUS_LABELS[d.status] }));
  if (!rows.length) return <p className="py-16 text-center text-sm text-slate-500">No leads yet</p>;
  return (
    <div className="h-64 w-full" role="img" aria-label="Leads by status">
      <ResponsiveContainer>
        <PieChart>
          <Pie data={rows} dataKey="count" nameKey="name" innerRadius={55} outerRadius={85} paddingAngle={2}>
            {rows.map((r) => (
              <Cell key={r.status} fill={STATUS_COLORS[r.status]} />
            ))}
          </Pie>
          <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }} />
        </PieChart>
      </ResponsiveContainer>
      <ul className="mt-2 flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-slate-600">
        {rows.map((r) => (
          <li key={r.status} className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full" style={{ background: STATUS_COLORS[r.status] }} /> {r.name} ({r.count})
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SourceBarChart({ data }: { data: Array<{ source: LeadSource; count: number }> }) {
  const rows = data.map((d) => ({ ...d, name: LEAD_SOURCE_LABELS[d.source] }));
  if (!rows.length) return <p className="py-16 text-center text-sm text-slate-500">No leads in this period</p>;
  return (
    <div className="h-64 w-full" role="img" aria-label="Leads by source">
      <ResponsiveContainer>
        <BarChart data={rows} layout="vertical" margin={{ left: 10, right: 16 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
          <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
          <YAxis type="category" dataKey="name" width={100} tick={{ fontSize: 12, fill: "#334155" }} axisLine={false} tickLine={false} />
          <Tooltip contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }} />
          <Bar dataKey="count" name="Leads" fill="#6366f1" radius={[0, 6, 6, 0]} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
