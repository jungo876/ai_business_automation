"use client";

import { useState } from "react";
import Link from "next/link";
import { Mail, MessageCircle, Pencil, Plus, Trash2, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Badge, EmptyState, Notice } from "@/components/ui/feedback";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";
import { timeAgo } from "@/lib/utils";
import type { WorkflowInput } from "@/lib/validation";
import { TEMPLATES, WorkflowEditor } from "./workflow-editor";

interface WorkflowRecord extends WorkflowInput {
  id: string;
  runs?: { total: number; running: number; completed: number; failed: number };
}

interface Run {
  id: string;
  workflow_name: string;
  lead_id: string | null;
  lead_name: string | null;
  status: string;
  current_step: number;
  step_count: number;
  error: string | null;
  created_at: string;
}

interface Outbound {
  id: string;
  channel: string;
  to_address: string;
  subject: string | null;
  status: string;
  provider: string | null;
  error: string | null;
  attempts: number;
  created_at: string;
}

const RUN_TONE: Record<string, "gray" | "amber" | "green" | "red" | "blue"> = {
  running: "blue",
  waiting: "amber",
  completed: "green",
  failed: "red",
  cancelled: "gray",
};
const OUT_TONE: Record<string, "gray" | "amber" | "green" | "red" | "blue"> = {
  queued: "gray",
  sending: "blue",
  sent: "green",
  failed: "red",
  skipped: "amber",
};

export function AutomationsView({
  initialWorkflows,
  runs,
  outbound,
  canManage,
  whatsappEnabled,
  providers,
  workflowLimit,
}: {
  initialWorkflows: WorkflowRecord[];
  runs: Run[];
  outbound: Outbound[];
  canManage: boolean;
  whatsappEnabled: boolean;
  providers: { email: string; whatsapp: string };
  workflowLimit: number | null;
}) {
  const toast = useToast();
  const [workflows, setWorkflows] = useState(initialWorkflows);
  const [editing, setEditing] = useState<{ id?: string; value: WorkflowInput } | null>(null);
  const [picking, setPicking] = useState(false);

  async function reload() {
    const res = await api<{ items: WorkflowRecord[] }>("/workflows");
    setWorkflows(res.items);
  }

  async function toggle(w: WorkflowRecord) {
    try {
      await api(`/workflows/${w.id}`, {
        method: "PUT",
        body: { name: w.name, description: w.description, trigger: w.trigger, conditions: w.conditions, steps: w.steps, isActive: !w.isActive },
      });
      await reload();
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update", "error");
    }
  }

  async function remove(w: WorkflowRecord) {
    if (!window.confirm(`Delete workflow "${w.name}"? Running sequences will be cancelled.`)) return;
    try {
      await api(`/workflows/${w.id}`, { method: "DELETE" });
      setWorkflows((x) => x.filter((y) => y.id !== w.id));
      toast("Workflow deleted");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not delete", "error");
    }
  }

  return (
    <div className="space-y-6">
      {(providers.email === "console" || providers.whatsapp === "mock") && (
        <Notice tone="amber">
          Development mode: {providers.email === "console" && "emails are logged but not delivered"}
          {providers.email === "console" && providers.whatsapp === "mock" && "; "}
          {providers.whatsapp === "mock" && "WhatsApp messages are recorded but not sent"}. Configure real providers before going live.
        </Notice>
      )}

      <Card>
        <CardHeader
          title="Workflows"
          description={workflowLimit != null ? `${workflows.length} of ${workflowLimit} on your plan` : undefined}
          action={
            canManage && (
              <Button onClick={() => setPicking(true)}>
                <Plus className="h-4 w-4" aria-hidden /> New workflow
              </Button>
            )
          }
        />
        {workflows.length === 0 ? (
          <EmptyState
            icon={<Workflow className="h-6 w-6" />}
            title="No workflows yet"
            description="Start from a template: a welcome email takes 30 seconds to set up."
            action={canManage && <Button onClick={() => setPicking(true)}>Choose a template</Button>}
          />
        ) : (
          <ul className="divide-y divide-slate-100">
            {workflows.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <p className="font-medium text-slate-900">{w.name}</p>
                    <Badge tone={w.isActive ? "green" : "gray"}>{w.isActive ? "Active" : "Paused"}</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {w.trigger === "lead.created" ? "When a lead is created" : `When status changes${w.conditions.toStatus ? ` to ${w.conditions.toStatus}` : ""}`} ·{" "}
                    {w.steps.length} step{w.steps.length === 1 ? "" : "s"}
                    {w.runs && ` · ${w.runs.total} runs (${w.runs.running} in progress, ${w.runs.failed} failed)`}
                  </p>
                </div>
                {canManage && (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => toggle(w)}>{w.isActive ? "Pause" : "Activate"}</Button>
                    <button onClick={() => setEditing({ id: w.id, value: { name: w.name, description: w.description, trigger: w.trigger, conditions: w.conditions, steps: w.steps, isActive: w.isActive } })} className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label={`Edit ${w.name}`}>
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button onClick={() => remove(w)} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Delete ${w.name}`}>
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader title="Recent runs" />
          {runs.length === 0 ? (
            <EmptyState title="No runs yet" description="Runs start when a matching lead event happens." />
          ) : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
              {runs.map((r) => (
                <li key={r.id} className="px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{r.workflow_name}</span>
                    <Badge tone={RUN_TONE[r.status] ?? "gray"}>{r.status}</Badge>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">
                    {r.lead_id ? <Link href={`/dashboard/leads/${r.lead_id}`} className="hover:underline">{r.lead_name}</Link> : "—"} · step{" "}
                    {Math.min(r.current_step + 1, r.step_count)}/{r.step_count} · {timeAgo(r.created_at)}
                  </p>
                  {r.error && <p className="mt-0.5 text-xs text-slate-500">{r.error}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card>
          <CardHeader title="Messages sent" description="Email and WhatsApp delivery log" />
          {outbound.length === 0 ? (
            <EmptyState title="No messages yet" />
          ) : (
            <ul className="max-h-96 divide-y divide-slate-100 overflow-y-auto">
              {outbound.map((o) => (
                <li key={o.id} className="px-5 py-3 text-sm">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex min-w-0 items-center gap-2">
                      {o.channel === "email" ? <Mail className="h-4 w-4 shrink-0 text-slate-400" aria-hidden /> : <MessageCircle className="h-4 w-4 shrink-0 text-emerald-500" aria-hidden />}
                      <span className="truncate">{o.subject ?? o.to_address}</span>
                    </span>
                    <Badge tone={OUT_TONE[o.status] ?? "gray"}>{o.status}</Badge>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-slate-500">
                    to {o.to_address} · {timeAgo(o.created_at)}
                    {o.attempts > 1 && ` · ${o.attempts} attempts`}
                  </p>
                  {o.error && <p className="mt-0.5 text-xs text-amber-700">{o.error}</p>}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <Dialog open={picking} onClose={() => setPicking(false)} title="Start from a template" size="lg">
        <div className="grid gap-3 sm:grid-cols-2">
          {TEMPLATES.map((t) => (
            <button
              key={t.key}
              onClick={() => {
                setPicking(false);
                setEditing({ value: structuredClone(t.value) });
              }}
              className="rounded-xl border border-slate-200 p-4 text-left hover:border-brand-300 hover:bg-brand-50/40"
            >
              <p className="font-medium text-slate-900">{t.label}</p>
              <p className="mt-1 text-xs text-slate-500">{t.description}</p>
            </button>
          ))}
          <button
            onClick={() => {
              setPicking(false);
              setEditing({ value: { name: "", description: "", trigger: "lead.created", conditions: {}, steps: [], isActive: true } });
            }}
            className="rounded-xl border border-dashed border-slate-300 p-4 text-left hover:border-brand-300"
          >
            <p className="font-medium text-slate-900">Blank workflow</p>
            <p className="mt-1 text-xs text-slate-500">Build your own sequence step by step.</p>
          </button>
        </div>
      </Dialog>

      <Dialog open={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? "Edit workflow" : "New workflow"} size="lg">
        {editing && (
          <WorkflowEditor
            initial={editing.value}
            workflowId={editing.id}
            whatsappEnabled={whatsappEnabled}
            onCancel={() => setEditing(null)}
            onSaved={async () => {
              setEditing(null);
              await reload();
              toast("Workflow saved");
            }}
          />
        )}
      </Dialog>
    </div>
  );
}
