"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge, Notice } from "@/components/ui/feedback";
import { Checkbox, Field, FormError, Input, Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";
import { cn, formatDate, formatNumber } from "@/lib/utils";
import type { PlanLimits, TenantRole } from "@/lib/types";
import { hardNavigate } from "@/lib/navigation";

interface Business {
  name: string;
  slug: string;
  widgetKey: string;
  phone: string | null;
  email: string | null;
  website: string | null;
  address: string | null;
  city: string | null;
  industry: string | null;
  notifyEmails: string[];
  allowedOrigins: string[];
}

interface AiSettings {
  assistantName: string;
  welcomeMessage: string;
  systemInstructions: string;
  fallbackBehavior: "handoff" | "general";
  temperature: number;
  maxAnswerTokens: number;
  retrievalTopK: number;
  minSimilarity: number;
  leadCaptureEnabled: boolean;
  widgetEnabled: boolean;
  widgetColor: string;
  widgetLanguage: "en" | "hi";
}

interface Member {
  userId: string;
  email: string;
  fullName: string;
  role: TenantRole;
  joinedAt: string;
}

const TABS = [
  { key: "business", label: "Business" },
  { key: "ai", label: "AI assistant" },
  { key: "widget", label: "Website widget" },
  { key: "whatsapp", label: "WhatsApp" },
  { key: "team", label: "Team" },
  { key: "plan", label: "Plan & usage" },
];

function CopyBox({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="relative">
      <pre className="overflow-x-auto rounded-lg bg-slate-900 p-3 pr-12 text-xs text-slate-100" aria-label={label}>
        <code>{value}</code>
      </pre>
      <button
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        }}
        className="absolute right-2 top-2 rounded-md bg-white/10 p-1.5 text-white hover:bg-white/20"
        aria-label={`Copy ${label}`}
      >
        {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      </button>
    </div>
  );
}

export function SettingsView(props: {
  tab: string;
  business: Business;
  ai: AiSettings;
  usage: { requests: number; failures: number; promptTokens: number; completionTokens: number; costUsd: number; latencyP50Ms: number | null; latencyP95Ms: number | null; outcomes: { outcome: string; count: number }[] };
  providers: { chat: { provider: string; model: string; circuit: string }[]; embeddings: { provider: string; model: string; circuit: string } | null };
  members: Member[];
  currentUserId: string;
  role: TenantRole;
  canManage: boolean;
  appUrl: string;
  plan: { name: string; limits: PlanLimits; status: string };
}) {
  const router = useRouter();
  const [tab, setTab] = useState(TABS.some((t) => t.key === props.tab) ? props.tab : "business");
  useEffect(() => {
    router.replace(`/dashboard/settings?tab=${tab}`, { scroll: false });
  }, [tab, router]);

  return (
    <div>
      <div className="mb-6 flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
        {TABS.map((t) => (
          <button
            key={t.key}
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              "whitespace-nowrap border-b-2 px-4 py-2.5 text-sm font-medium",
              tab === t.key ? "border-brand-600 text-brand-700" : "border-transparent text-slate-500 hover:text-slate-800",
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {!props.canManage && tab !== "plan" && (
        <div className="mb-4">
          <Notice tone="blue">You have view-only access. Ask an owner or admin to change settings.</Notice>
        </div>
      )}
      {tab === "business" && <BusinessTab business={props.business} disabled={!props.canManage} />}
      {tab === "ai" && <AiTab ai={props.ai} usage={props.usage} providers={props.providers} disabled={!props.canManage} />}
      {tab === "widget" && <WidgetTab business={props.business} ai={props.ai} appUrl={props.appUrl} disabled={!props.canManage} />}
      {tab === "whatsapp" && <WhatsAppTab appUrl={props.appUrl} canManage={props.canManage} whatsappEnabled={Boolean(props.plan.limits.whatsapp_enabled)} />}
      {tab === "team" && <TeamTab members={props.members} currentUserId={props.currentUserId} role={props.role} canManage={props.canManage} />}
      {tab === "plan" && <PlanTab plan={props.plan} usage={props.usage} />}
    </div>
  );
}

function BusinessTab({ business, disabled }: { business: Business; disabled: boolean }) {
  const toast = useToast();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const list = (k: string) =>
      String(fd.get(k) ?? "")
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    setSaving(true);
    setErrors({});
    setFormError(null);
    try {
      await api("/settings/business", {
        method: "PATCH",
        body: {
          name: String(fd.get("name") ?? ""),
          phone: String(fd.get("phone") ?? ""),
          email: String(fd.get("email") ?? ""),
          website: String(fd.get("website") ?? ""),
          address: String(fd.get("address") ?? ""),
          city: String(fd.get("city") ?? ""),
          industry: String(fd.get("industry") ?? ""),
          notifyEmails: list("notifyEmails"),
          allowedOrigins: list("allowedOrigins"),
        },
      });
      toast("Business settings saved");
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader title="Business profile" description="Used by the assistant and in automated messages ({{business.name}}, {{business.phone}})." />
      <CardBody>
        <form onSubmit={onSubmit} className="space-y-4">
          <FormError message={formError} />
          <fieldset disabled={disabled} className="grid gap-4 sm:grid-cols-2">
            <Field label="Business name" htmlFor="b-name" error={errors.name}>
              <Input id="b-name" name="name" defaultValue={business.name} />
            </Field>
            <Field label="Industry" htmlFor="b-industry">
              <Input id="b-industry" name="industry" defaultValue={business.industry ?? ""} />
            </Field>
            <Field label="Phone" htmlFor="b-phone" error={errors.phone}>
              <Input id="b-phone" name="phone" defaultValue={business.phone ?? ""} />
            </Field>
            <Field label="Email" htmlFor="b-email" error={errors.email}>
              <Input id="b-email" name="email" type="email" defaultValue={business.email ?? ""} />
            </Field>
            <Field label="Website" htmlFor="b-website">
              <Input id="b-website" name="website" defaultValue={business.website ?? ""} />
            </Field>
            <Field label="City" htmlFor="b-city">
              <Input id="b-city" name="city" defaultValue={business.city ?? ""} />
            </Field>
            <Field label="Address" htmlFor="b-address" className="sm:col-span-2">
              <Textarea id="b-address" name="address" rows={2} defaultValue={business.address ?? ""} />
            </Field>
            <Field label="New-lead notification emails" htmlFor="b-notify" error={errors["notifyEmails.0"] ?? errors.notifyEmails} hint="One per line. These people get an email for every new lead." className="sm:col-span-2">
              <Textarea id="b-notify" name="notifyEmails" rows={2} defaultValue={business.notifyEmails.join("\n")} />
            </Field>
          </fieldset>
          {!disabled && (
            <div className="flex justify-end">
              <Button type="submit" loading={saving}>Save</Button>
            </div>
          )}
          <input type="hidden" name="allowedOrigins" value={business.allowedOrigins.join("\n")} />
        </form>
      </CardBody>
    </Card>
  );
}

function AiTab({ ai, usage, providers, disabled }: { ai: AiSettings; usage: { requests: number; failures: number; latencyP50Ms: number | null; latencyP95Ms: number | null; outcomes: { outcome: string; count: number }[] }; providers: { chat: { provider: string; model: string; circuit: string }[]; embeddings: { provider: string; model: string; circuit: string } | null }; disabled: boolean }) {
  const toast = useToast();
  const [s, setS] = useState(ai);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setSaving(true);
    setError(null);
    try {
      const updated = await api<AiSettings>("/settings/ai", { method: "PATCH", body: s });
      setS(updated);
      toast("Assistant settings saved");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <Card className="lg:col-span-2">
        <CardHeader title="Assistant behaviour" description="Your instructions are added to built-in safety rules; they can't switch those rules off." />
        <CardBody>
          <FormError message={error} />
          <fieldset disabled={disabled} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Assistant name" htmlFor="ai-name">
                <Input id="ai-name" value={s.assistantName} onChange={(e) => setS({ ...s, assistantName: e.target.value })} maxLength={60} />
              </Field>
              <Field label="When the answer isn't in your documents" htmlFor="ai-fallback">
                <Select id="ai-fallback" value={s.fallbackBehavior} onChange={(e) => setS({ ...s, fallbackBehavior: e.target.value as AiSettings["fallbackBehavior"] })}>
                  <option value="handoff">Say so and offer to connect with the team (recommended)</option>
                  <option value="general">Give general guidance, clearly labelled</option>
                </Select>
              </Field>
            </div>
            <Field label="Welcome message" htmlFor="ai-welcome">
              <Input id="ai-welcome" value={s.welcomeMessage} onChange={(e) => setS({ ...s, welcomeMessage: e.target.value })} maxLength={500} />
            </Field>
            <Field label="Instructions for your assistant" htmlFor="ai-instructions" hint={`${s.systemInstructions.length}/4000 · e.g. "Always mention free home delivery above ₹500. Reply in Hinglish if the customer does."`}>
              <Textarea id="ai-instructions" rows={6} value={s.systemInstructions} onChange={(e) => setS({ ...s, systemInstructions: e.target.value })} maxLength={4000} />
            </Field>
            <details className="rounded-lg border border-slate-200 p-4">
              <summary className="cursor-pointer text-sm font-medium text-slate-700">Advanced retrieval settings</summary>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <Field label="Sources per answer" htmlFor="ai-topk" hint="1–12. More sources = more context, slower answers.">
                  <Input id="ai-topk" type="number" min={1} max={12} value={s.retrievalTopK} onChange={(e) => setS({ ...s, retrievalTopK: Number(e.target.value) })} />
                </Field>
                <Field label="Minimum similarity" htmlFor="ai-minsim" hint="0–1. Higher = stricter matching.">
                  <Input id="ai-minsim" type="number" step="0.05" min={0} max={1} value={s.minSimilarity} onChange={(e) => setS({ ...s, minSimilarity: Number(e.target.value) })} />
                </Field>
                <Field label="Max answer length (tokens)" htmlFor="ai-max">
                  <Input id="ai-max" type="number" min={64} max={2000} value={s.maxAnswerTokens} onChange={(e) => setS({ ...s, maxAnswerTokens: Number(e.target.value) })} />
                </Field>
                <Field label="Creativity (temperature)" htmlFor="ai-temp" hint="0 = consistent, 1 = varied. Some models ignore this.">
                  <Input id="ai-temp" type="number" step="0.1" min={0} max={1} value={s.temperature} onChange={(e) => setS({ ...s, temperature: Number(e.target.value) })} />
                </Field>
              </div>
            </details>
            <Checkbox label="Offer to capture the visitor's contact details when the assistant can't answer" checked={s.leadCaptureEnabled} onChange={(e) => setS({ ...s, leadCaptureEnabled: e.target.checked })} />
          </fieldset>
          {!disabled && (
            <div className="mt-4 flex justify-end">
              <Button onClick={save} loading={saving}>Save</Button>
            </div>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Last 30 days" />
        <CardBody className="space-y-3 text-sm">
          <p className="flex justify-between"><span className="text-slate-500">AI calls</span><span className="font-medium">{formatNumber(usage.requests)}</span></p>
          <p className="flex justify-between"><span className="text-slate-500">Failures</span><span className="font-medium">{formatNumber(usage.failures)}</span></p>
          <p className="flex justify-between"><span className="text-slate-500">Median latency</span><span className="font-medium">{usage.latencyP50Ms ? `${(usage.latencyP50Ms / 1000).toFixed(1)}s` : "—"}</span></p>
          <p className="flex justify-between"><span className="text-slate-500">p95 latency</span><span className="font-medium">{usage.latencyP95Ms ? `${(usage.latencyP95Ms / 1000).toFixed(1)}s` : "—"}</span></p>
          <div className="border-t border-slate-100 pt-3">
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Answer outcomes</p>
            {usage.outcomes.length === 0 ? <p className="text-slate-500">No answers yet</p> : usage.outcomes.map((o) => (
              <p key={o.outcome} className="flex justify-between"><span className="capitalize text-slate-600">{o.outcome.replace("_", " ")}</span><span>{o.count}</span></p>
            ))}
          </div>
          <div className="border-t border-slate-100 pt-3 text-xs text-slate-500">
            <p className="mb-1 font-medium uppercase tracking-wide">Models (set by your provider)</p>
            {providers.chat.length === 0 ? <p>No chat model configured</p> : providers.chat.map((c, i) => (
              <p key={i}>{i === 0 ? "Primary" : "Fallback"}: {c.model} <Badge tone={c.circuit === "closed" ? "green" : "red"}>{c.circuit === "closed" ? "healthy" : c.circuit}</Badge></p>
            ))}
            <p>Embeddings: {providers.embeddings?.model ?? "not configured"}</p>
          </div>
        </CardBody>
      </Card>
    </div>
  );
}

function WidgetTab({ business, ai, appUrl, disabled }: { business: Business; ai: AiSettings; appUrl: string; disabled: boolean }) {
  const toast = useToast();
  const [key, setKey] = useState(business.widgetKey);
  const [color, setColor] = useState(ai.widgetColor);
  const [enabled, setEnabled] = useState(ai.widgetEnabled);
  const [language, setLanguage] = useState<"en" | "hi">(ai.widgetLanguage ?? "en");
  const [origins, setOrigins] = useState(business.allowedOrigins.join("\n"));
  const [saving, setSaving] = useState(false);

  const snippet = `<script src="${appUrl}/embed.js" data-key="${key}" async></script>`;
  const formSnippet = `<form id="enquiry">
  <input name="name" required placeholder="Name">
  <input name="phone" placeholder="Phone">
  <input name="email" type="email" placeholder="Email">
  <textarea name="message" placeholder="Message"></textarea>
  <button>Send</button>
</form>
<script>
document.getElementById("enquiry").addEventListener("submit", async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(e.target));
  const res = await fetch("${appUrl}/api/v1/public/leads", {
    method: "POST",
    headers: { "content-type": "application/json", "x-widget-key": "${key}" },
    body: JSON.stringify(data),
  });
  e.target.innerHTML = res.ok ? "Thank you! We'll be in touch." : "Sorry, please try again.";
});
</script>`;

  async function save() {
    setSaving(true);
    try {
      await api("/settings/ai", { method: "PATCH", body: { widgetColor: color, widgetEnabled: enabled, widgetLanguage: language } });
      await api("/settings/business", {
        method: "PATCH",
        body: { allowedOrigins: origins.split(/[\n,]/).map((s) => s.trim()).filter(Boolean) },
      });
      toast("Widget settings saved");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not save", "error");
    } finally {
      setSaving(false);
    }
  }

  async function rotate() {
    if (!window.confirm("Generate a new widget key? The current embed code will stop working until you update your website.")) return;
    try {
      const res = await api<{ widgetKey: string }>("/settings/widget-key", { body: {} });
      setKey(res.widgetKey);
      toast("New widget key generated");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not rotate key", "error");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Add the chat widget to your website" description="Paste this just before </body> on every page (works with WordPress, Wix, Shopify and plain HTML)." />
        <CardBody className="space-y-4">
          <CopyBox value={snippet} label="Embed code" />
          <a href={`/widget/${key}`} target="_blank" rel="noopener" className="inline-block text-sm font-medium text-brand-700 hover:underline">
            Preview widget in a new tab →
          </a>
          <details>
            <summary className="cursor-pointer text-sm font-medium text-slate-700">Use your own HTML form instead</summary>
            <div className="mt-3"><CopyBox value={formSnippet} label="Form snippet" /></div>
          </details>
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Appearance & security" />
        <CardBody>
          <fieldset disabled={disabled} className="space-y-4">
            <Checkbox label="Widget enabled" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
            <Field label="Widget language" htmlFor="w-lang" hint="Buttons and labels in the widget. The assistant always replies in the customer's language.">
              <Select id="w-lang" value={language} onChange={(e) => setLanguage(e.target.value as "en" | "hi")}>
                <option value="en">English</option>
                <option value="hi">हिन्दी (Hindi)</option>
              </Select>
            </Field>
            <Field label="Brand colour" htmlFor="w-color">
              <div className="flex items-center gap-3">
                <input id="w-color" type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-10 w-14 cursor-pointer rounded border border-slate-300" />
                <Input value={color} onChange={(e) => setColor(e.target.value)} className="w-32 font-mono" aria-label="Hex colour" />
              </div>
            </Field>
            <Field label="Allowed websites" htmlFor="w-origins" hint="One per line, e.g. https://www.example.in. Leave empty to allow any website. Stops other sites from embedding your widget in browsers; scripted abuse is limited by rate limits and your plan quota.">
              <Textarea id="w-origins" rows={3} value={origins} onChange={(e) => setOrigins(e.target.value)} />
            </Field>
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant="outline" onClick={rotate}>
                <RefreshCw className="h-4 w-4" aria-hidden /> Rotate widget key
              </Button>
              <Button onClick={save} loading={saving}>Save</Button>
            </div>
          </fieldset>
        </CardBody>
      </Card>
    </div>
  );
}

function TeamTab({ members, currentUserId, role, canManage }: { members: Member[]; currentUserId: string; role: TenantRole; canManage: boolean }) {
  const toast = useToast();
  const [list, setList] = useState(members);
  const [invites, setInvites] = useState<Array<{ id: string; email: string; role: string; expiresAt: string }>>([]);
  const [email, setEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canManage) return;
    api<{ items: typeof invites }>("/invitations").then((r) => setInvites(r.items)).catch(() => {});
  }, [canManage]);

  async function invite(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api("/invitations", { body: { email, role: inviteRole } });
      const r = await api<{ items: typeof invites }>("/invitations");
      setInvites(r.items);
      setEmail("");
      toast("Invitation sent");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not invite", "error");
    } finally {
      setBusy(false);
    }
  }

  async function changeRole(m: Member, newRole: TenantRole) {
    try {
      await api(`/members/${m.userId}`, { method: "PATCH", body: { role: newRole } });
      setList((l) => l.map((x) => (x.userId === m.userId ? { ...x, role: newRole } : x)));
      toast("Role updated");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not change role", "error");
    }
  }

  async function removeMember(m: Member) {
    if (!window.confirm(m.userId === currentUserId ? "Leave this business?" : `Remove ${m.email}?`)) return;
    try {
      await api(`/members/${m.userId}`, { method: "DELETE" });
      if (m.userId === currentUserId) hardNavigate("/dashboard");
      setList((l) => l.filter((x) => x.userId !== m.userId));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not remove", "error");
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader title="Team members" description="Owners & admins manage settings and documents. Members work with leads and the assistant." />
        <ul className="divide-y divide-slate-100">
          {list.map((m) => (
            <li key={m.userId} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">{m.fullName || m.email} {m.userId === currentUserId && <span className="text-xs text-slate-400">(you)</span>}</p>
                <p className="text-xs text-slate-500">{m.email} · joined {formatDate(m.joinedAt)}</p>
              </div>
              {canManage && m.userId !== currentUserId && (m.role !== "owner" || role === "owner") ? (
                <Select value={m.role} onChange={(e) => changeRole(m, e.target.value as TenantRole)} className="w-32" aria-label={`Role for ${m.email}`}>
                  {role === "owner" && <option value="owner">Owner</option>}
                  <option value="admin">Admin</option>
                  <option value="member">Member</option>
                </Select>
              ) : (
                <Badge tone={m.role === "owner" ? "brand" : "gray"}>{m.role}</Badge>
              )}
              {((canManage && m.userId !== currentUserId && (m.role !== "owner" || role === "owner")) || (m.userId === currentUserId && m.role !== "owner")) && (
                <button onClick={() => removeMember(m)} className="rounded p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600" aria-label={`Remove ${m.email}`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </Card>
      {canManage && (
        <Card>
          <CardHeader title="Invite a teammate" description="They'll receive an email link valid for 7 days." />
          <CardBody>
            <form onSubmit={invite} className="flex flex-col gap-3 sm:flex-row">
              <Input type="email" required placeholder="colleague@business.in" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Email" className="flex-1" />
              <Select value={inviteRole} onChange={(e) => setInviteRole(e.target.value as "member" | "admin")} className="sm:w-36" aria-label="Role">
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </Select>
              <Button type="submit" loading={busy}>Send invite</Button>
            </form>
            {invites.length > 0 && (
              <ul className="mt-4 divide-y divide-slate-100 rounded-lg border border-slate-200">
                {invites.map((i) => (
                  <li key={i.id} className="flex items-center justify-between px-3 py-2 text-sm">
                    <span>{i.email} <Badge tone="gray">{i.role}</Badge></span>
                    <button
                      className="text-xs text-red-600 hover:underline"
                      onClick={async () => {
                        await api(`/invitations/${i.id}`, { method: "DELETE" });
                        setInvites((x) => x.filter((y) => y.id !== i.id));
                      }}
                    >
                      Revoke
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      )}
    </div>
  );
}

function PlanTab({ plan, usage }: { plan: { name: string; limits: PlanLimits; status: string }; usage: { requests: number } }) {
  const l = plan.limits;
  const rows: Array<[string, number | null | undefined]> = [
    ["AI replies per month", l.ai_messages_per_month],
    ["Leads per month", l.leads_per_month],
    ["Documents", l.documents],
    ["Storage (MB)", l.storage_mb],
    ["Team members", l.members],
    ["Workflows", l.workflows],
  ];
  return (
    <Card>
      <CardHeader title={`${plan.name} plan`} description={`Status: ${plan.status}`} action={<a href="/contact?plan=growth" className="text-sm font-medium text-brand-700 hover:underline">Change plan</a>} />
      <CardBody>
        <dl className="grid gap-4 sm:grid-cols-3">
          {rows.map(([k, v]) => (
            <div key={k} className="rounded-lg bg-slate-50 p-3">
              <dt className="text-xs text-slate-500">{k}</dt>
              <dd className="mt-1 font-semibold">{v == null ? "Unlimited" : formatNumber(v)}</dd>
            </div>
          ))}
          <div className="rounded-lg bg-slate-50 p-3">
            <dt className="text-xs text-slate-500">WhatsApp</dt>
            <dd className="mt-1 font-semibold">{l.whatsapp_enabled ? "Included" : "Not included"}</dd>
          </div>
        </dl>
        <p className="mt-4 text-xs text-slate-500">AI calls in the last 30 days: {formatNumber(usage.requests)}. Online payments are not yet integrated; plan changes are handled by our team.</p>
      </CardBody>
    </Card>
  );
}

function WhatsAppTab({ appUrl, canManage, whatsappEnabled }: { appUrl: string; canManage: boolean; whatsappEnabled: boolean }) {
  const toast = useToast();
  const [items, setItems] = useState<Array<{ id: string; phoneNumberId: string; displayPhone: string | null; botEnabled: boolean; isActive: boolean }> | null>(null);
  const [pnid, setPnid] = useState("");
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api<{ items: Array<{ id: string; phoneNumberId: string; displayPhone: string | null; botEnabled: boolean; isActive: boolean }> }>("/channels/whatsapp")
        .then((r) => setItems(r.items))
        .catch(() => setItems([])),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  async function connect(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api("/channels/whatsapp", { body: { phoneNumberId: pnid.trim(), displayPhone: phone, botEnabled: true } });
      setPnid("");
      setPhone("");
      toast("WhatsApp number connected");
      await load();
    } catch (err) {
      setError(err instanceof ApiError ? (Object.values(err.fieldErrors())[0] ?? err.message) : "Could not connect");
    } finally {
      setBusy(false);
    }
  }

  async function toggle(id: string, botEnabled: boolean) {
    await api(`/channels/whatsapp/${id}`, { method: "PATCH", body: { botEnabled } });
    await load();
  }
  async function remove(id: string) {
    if (!window.confirm("Disconnect this WhatsApp number? Messages to it will no longer reach your inbox.")) return;
    await api(`/channels/whatsapp/${id}`, { method: "DELETE" });
    await load();
  }

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Card>
        <CardHeader title="Connected WhatsApp numbers" description="Customers who message these numbers appear in your Inbox. The AI answers until someone on your team takes over." />
        <CardBody className="space-y-4">
          {!whatsappEnabled && <Notice tone="amber">WhatsApp is included in the Growth plan and above.</Notice>}
          {items === null ? (
            <p className="text-sm text-slate-500">Loading…</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-slate-500">No numbers connected yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
              {items.map((i) => (
                <li key={i.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                  <span className="flex-1">
                    <span className="font-medium">{i.displayPhone ?? "WhatsApp number"}</span>
                    <span className="block font-mono text-xs text-slate-500">ID {i.phoneNumberId}</span>
                  </span>
                  {canManage ? (
                    <>
                      <Checkbox label="AI auto-reply" checked={i.botEnabled} onChange={(e) => toggle(i.id, e.target.checked)} />
                      <button onClick={() => remove(i.id)} className="rounded p-1.5 text-slate-400 hover:text-red-600" aria-label="Disconnect number">
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  ) : (
                    <Badge tone={i.botEnabled ? "green" : "gray"}>{i.botEnabled ? "AI on" : "AI off"}</Badge>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canManage && whatsappEnabled && (
            <form onSubmit={connect} className="space-y-3 border-t border-slate-100 pt-4">
              <FormError message={error} />
              <Field label="Phone number ID (from Meta)" htmlFor="wa-pnid" hint="WhatsApp Manager, then API Setup, then Phone number ID (a long number)">
                <Input id="wa-pnid" value={pnid} onChange={(e) => setPnid(e.target.value)} inputMode="numeric" placeholder="109876543210987" />
              </Field>
              <Field label="Display phone number" htmlFor="wa-phone">
                <Input id="wa-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98765 43210" />
              </Field>
              <Button type="submit" loading={busy} disabled={!pnid.trim()}>Connect number</Button>
            </form>
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Setup with Meta (one time)" description="Uses the official WhatsApp Business Cloud API." />
        <CardBody className="space-y-3 text-sm text-slate-700">
          <ol className="list-decimal space-y-2 pl-5">
            <li>Your provider adds your WhatsApp number to the platform&apos;s WhatsApp Business account in Meta Business Manager.</li>
            <li>Copy the <b>Phone number ID</b> and connect it here.</li>
            <li>The platform webhook (configured once by your provider) is:</li>
          </ol>
          <CopyBox value={`${appUrl}/api/v1/webhooks/whatsapp`} label="Webhook URL" />
          <p className="text-xs text-slate-500">
            WhatsApp allows free-text replies within 24 hours of the customer&apos;s last message. After that, only approved templates (set up in Automations) can be sent.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
