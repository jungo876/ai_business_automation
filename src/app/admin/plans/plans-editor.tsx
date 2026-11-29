"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Checkbox, Field, FormError, Input, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";

interface Plan {
  id: string;
  name: string;
  description: string;
  priceInrMonthly: number;
  limits: Record<string, unknown>;
  features: string[];
  isActive: boolean;
  isPublic: boolean;
  sortOrder: number;
}

const LIMIT_KEYS = [
  ["ai_messages_per_month", "AI replies / month"],
  ["leads_per_month", "Leads / month"],
  ["documents", "Documents"],
  ["storage_mb", "Storage (MB)"],
  ["members", "Team members"],
  ["workflows", "Workflows"],
] as const;

function PlanCard({ plan, onSaved }: { plan: Plan; onSaved: (p: Plan) => void }) {
  const toast = useToast();
  const [p, setP] = useState(plan);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const lim = (k: string) => (p.limits[k] === null || p.limits[k] === undefined ? "" : String(p.limits[k]));
  const setLim = (k: string, v: string) => setP({ ...p, limits: { ...p.limits, [k]: v.trim() === "" ? null : Number(v) } });

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const body = {
        ...p,
        limits: {
          ...Object.fromEntries(LIMIT_KEYS.map(([k]) => [k, p.limits[k] ?? null])),
          whatsapp_enabled: Boolean(p.limits.whatsapp_enabled),
        },
      };
      await api("/admin/plans", { body });
      onSaved(p);
      toast(`${p.name} saved`);
    } catch (err) {
      setError(err instanceof ApiError ? `${err.message}${err.details ? `: ${JSON.stringify(err.details)}` : ""}` : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader title={<span>{p.name} <code className="text-xs text-slate-400">{p.id}</code></span>} />
      <CardBody className="space-y-4">
        <FormError message={error} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" htmlFor={`${p.id}-name`}><Input id={`${p.id}-name`} value={p.name} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
          <Field label="Price (₹ / month, 0 = custom)" htmlFor={`${p.id}-price`}><Input id={`${p.id}-price`} type="number" min={0} value={p.priceInrMonthly} onChange={(e) => setP({ ...p, priceInrMonthly: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Description" htmlFor={`${p.id}-desc`}><Input id={`${p.id}-desc`} value={p.description} onChange={(e) => setP({ ...p, description: e.target.value })} /></Field>
        <div className="grid gap-3 sm:grid-cols-3">
          {LIMIT_KEYS.map(([k, label]) => (
            <Field key={k} label={label} htmlFor={`${p.id}-${k}`} hint="Empty = unlimited">
              <Input id={`${p.id}-${k}`} type="number" min={0} value={lim(k)} onChange={(e) => setLim(k, e.target.value)} />
            </Field>
          ))}
        </div>
        <Field label="Features (one per line)" htmlFor={`${p.id}-features`}>
          <Textarea id={`${p.id}-features`} rows={4} value={p.features.join("\n")} onChange={(e) => setP({ ...p, features: e.target.value.split("\n").map((s) => s.trim()).filter(Boolean) })} />
        </Field>
        <div className="flex flex-wrap gap-6">
          <Checkbox label="WhatsApp included" checked={Boolean(p.limits.whatsapp_enabled)} onChange={(e) => setP({ ...p, limits: { ...p.limits, whatsapp_enabled: e.target.checked } })} />
          <Checkbox label="Active" checked={p.isActive} onChange={(e) => setP({ ...p, isActive: e.target.checked })} />
          <Checkbox label="Shown on pricing page" checked={p.isPublic} onChange={(e) => setP({ ...p, isPublic: e.target.checked })} />
        </div>
        <div className="flex justify-end"><Button onClick={save} loading={saving}>Save plan</Button></div>
      </CardBody>
    </Card>
  );
}

export function PlansEditor({ plans }: { plans: Plan[] }) {
  const [list, setList] = useState(plans);
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {list.map((p) => (
        <PlanCard key={p.id} plan={p} onSaved={(np) => setList((l) => l.map((x) => (x.id === np.id ? np : x)))} />
      ))}
    </div>
  );
}
