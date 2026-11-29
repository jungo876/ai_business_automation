"use client";

import { useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox, Field, FormError, Input, Select, Textarea } from "@/components/ui/form";
import { api, ApiError } from "@/lib/api-client";
import { workflowSchema, type WorkflowInput, type WorkflowStep } from "@/lib/validation";
import { LEAD_SOURCES, LEAD_SOURCE_LABELS, LEAD_STATUSES, LEAD_STATUS_LABELS } from "@/lib/types";

export const TEMPLATES: Array<{ key: string; label: string; description: string; value: WorkflowInput }> = [
  {
    key: "welcome",
    label: "Instant welcome email",
    description: "Thank new leads within seconds and alert your team.",
    value: {
      name: "Instant welcome email",
      description: "Thanks every new enquiry and notifies the team.",
      trigger: "lead.created",
      conditions: {},
      isActive: true,
      steps: [
        {
          type: "send_email",
          to: "lead",
          subject: "Thanks for contacting {{business.name}}",
          body: "Hi {{lead.name}},\n\nThank you for reaching out to {{business.name}}. We've received your enquiry and a member of our team will get back to you shortly.\n\nIf it's urgent, call us on {{business.phone}}.\n\nRegards,\n{{business.name}}",
        },
        { type: "add_note", body: "Welcome email sent automatically" },
      ],
    },
  },
  {
    key: "sequence",
    label: "3-day follow-up sequence",
    description: "Two gentle reminders if the lead hasn't been closed.",
    value: {
      name: "3-day follow-up",
      description: "Day 1 and day 3 reminders; stops automatically when the lead is won or lost.",
      trigger: "lead.created",
      conditions: {},
      isActive: true,
      steps: [
        { type: "wait", minutes: 1440 },
        {
          type: "send_email",
          to: "lead",
          subject: "Following up on your enquiry",
          body: "Hi {{lead.name}},\n\nJust checking in on your enquiry with {{business.name}}. Is there anything we can help you with?\n\nReply to this email or call {{business.phone}}.",
        },
        { type: "wait", minutes: 2880 },
        {
          type: "send_email",
          to: "lead",
          subject: "Still looking?",
          body: "Hi {{lead.name}},\n\nWe'd love to help. Let us know a convenient time to talk.\n\n{{business.name}}",
        },
      ],
    },
  },
  {
    key: "whatsapp",
    label: "WhatsApp welcome (template)",
    description: "Sends your approved WhatsApp template to new leads.",
    value: {
      name: "WhatsApp welcome",
      description: "Requires an approved template named lead_welcome in your Meta account.",
      trigger: "lead.created",
      conditions: {},
      isActive: true,
      steps: [{ type: "send_whatsapp", templateName: "lead_welcome", languageCode: "en", params: ["{{lead.name}}", "{{business.name}}"] }],
    },
  },
  {
    key: "won",
    label: "Thank-you when won",
    description: "Sends a thank-you email when a lead is marked Won.",
    value: {
      name: "Thank you on win",
      description: "",
      trigger: "lead.status_changed",
      conditions: { toStatus: "won" },
      isActive: true,
      steps: [
        {
          type: "send_email",
          to: "lead",
          subject: "Welcome to {{business.name}}!",
          body: "Hi {{lead.name}},\n\nThank you for choosing {{business.name}}. We're excited to work with you.",
        },
      ],
    },
  },
];

const BLANK_STEP: Record<WorkflowStep["type"], WorkflowStep> = {
  wait: { type: "wait", minutes: 60 },
  send_email: { type: "send_email", to: "lead", subject: "", body: "" },
  send_whatsapp: { type: "send_whatsapp", templateName: "", languageCode: "en", params: [] },
  update_status: { type: "update_status", status: "contacted" },
  add_note: { type: "add_note", body: "" },
};

const STEP_LABELS: Record<WorkflowStep["type"], string> = {
  wait: "Wait",
  send_email: "Send email",
  send_whatsapp: "Send WhatsApp template",
  update_status: "Change lead status",
  add_note: "Add note to timeline",
};

export function WorkflowEditor({
  initial,
  workflowId,
  whatsappEnabled,
  onSaved,
  onCancel,
}: {
  initial: WorkflowInput;
  workflowId?: string;
  whatsappEnabled: boolean;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [wf, setWf] = useState<WorkflowInput>(initial);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const setStep = (i: number, s: WorkflowStep) => setWf((w) => ({ ...w, steps: w.steps.map((x, j) => (j === i ? s : x)) }));
  const moveStep = (i: number, d: -1 | 1) =>
    setWf((w) => {
      const steps = [...w.steps];
      const j = i + d;
      if (j < 0 || j >= steps.length) return w;
      [steps[i], steps[j]] = [steps[j], steps[i]];
      return { ...w, steps };
    });

  async function save() {
    const parsed = workflowSchema.safeParse(wf);
    if (!parsed.success) {
      const first = parsed.error.issues[0];
      setError(`${first.path.join(" › ") || "Workflow"}: ${first.message}`);
      return;
    }
    setError(null);
    setSaving(true);
    try {
      if (workflowId) await api(`/workflows/${workflowId}`, { method: "PUT", body: parsed.data });
      else await api("/workflows", { body: parsed.data });
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save workflow");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <FormError message={error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="wf-name" required>
          <Input id="wf-name" value={wf.name} onChange={(e) => setWf({ ...wf, name: e.target.value })} />
        </Field>
        <Field label="When" htmlFor="wf-trigger">
          <Select id="wf-trigger" value={wf.trigger} onChange={(e) => setWf({ ...wf, trigger: e.target.value as WorkflowInput["trigger"], conditions: {} })}>
            <option value="lead.created">A new lead is created</option>
            <option value="lead.status_changed">A lead&apos;s status changes</option>
          </Select>
        </Field>
      </div>

      {wf.trigger === "lead.created" ? (
        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Only for these sources (none selected = all)</legend>
          <div className="mt-2 flex flex-wrap gap-4">
            {LEAD_SOURCES.map((s) => (
              <Checkbox
                key={s}
                label={LEAD_SOURCE_LABELS[s]}
                checked={wf.conditions.sources?.includes(s) ?? false}
                onChange={(e) => {
                  const cur = new Set(wf.conditions.sources ?? []);
                  if (e.target.checked) cur.add(s);
                  else cur.delete(s);
                  setWf({ ...wf, conditions: { ...wf.conditions, sources: cur.size ? [...cur] : undefined } });
                }}
              />
            ))}
          </div>
        </fieldset>
      ) : (
        <Field label="Changes to" htmlFor="wf-to">
          <Select
            id="wf-to"
            value={wf.conditions.toStatus ?? ""}
            onChange={(e) => setWf({ ...wf, conditions: { toStatus: (e.target.value || undefined) as WorkflowInput["conditions"]["toStatus"] } })}
          >
            <option value="">Any status</option>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>{LEAD_STATUS_LABELS[s]}</option>
            ))}
          </Select>
        </Field>
      )}

      <div>
        <h3 className="text-sm font-medium text-slate-700">Steps</h3>
        <p className="text-xs text-slate-500">
          Placeholders: <code>{"{{lead.name}}"}</code> <code>{"{{lead.email}}"}</code> <code>{"{{lead.phone}}"}</code> <code>{"{{business.name}}"}</code>{" "}
          <code>{"{{business.phone}}"}</code> <code>{"{{link}}"}</code>
        </p>
        <ol className="mt-3 space-y-3">
          {wf.steps.map((s, i) => (
            <li key={i} className="rounded-xl border border-slate-200 bg-slate-50/50 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Step {i + 1}: {STEP_LABELS[s.type]}
                </span>
                <div className="flex gap-1">
                  <button type="button" onClick={() => moveStep(i, -1)} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Move up"><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" onClick={() => moveStep(i, 1)} className="rounded p-1 text-slate-400 hover:text-slate-700" aria-label="Move down"><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" onClick={() => setWf({ ...wf, steps: wf.steps.filter((_, j) => j !== i) })} className="rounded p-1 text-slate-400 hover:text-red-600" aria-label="Remove step"><Trash2 className="h-4 w-4" /></button>
                </div>
              </div>
              {s.type === "wait" && (
                <div className="flex items-center gap-2 text-sm">
                  Wait
                  <Input type="number" min={1} className="w-24" value={s.minutes >= 1440 && s.minutes % 1440 === 0 ? s.minutes / 1440 : s.minutes >= 60 && s.minutes % 60 === 0 ? s.minutes / 60 : s.minutes} aria-label="Wait amount"
                    onChange={(e) => {
                      const unit = s.minutes >= 1440 && s.minutes % 1440 === 0 ? 1440 : s.minutes >= 60 && s.minutes % 60 === 0 ? 60 : 1;
                      setStep(i, { ...s, minutes: Math.max(1, Number(e.target.value || 1)) * unit });
                    }} />
                  <Select className="w-32" aria-label="Wait unit"
                    value={s.minutes >= 1440 && s.minutes % 1440 === 0 ? "1440" : s.minutes >= 60 && s.minutes % 60 === 0 ? "60" : "1"}
                    onChange={(e) => {
                      const cur = s.minutes >= 1440 && s.minutes % 1440 === 0 ? s.minutes / 1440 : s.minutes >= 60 && s.minutes % 60 === 0 ? s.minutes / 60 : s.minutes;
                      setStep(i, { ...s, minutes: cur * Number(e.target.value) });
                    }}>
                    <option value="1">minutes</option>
                    <option value="60">hours</option>
                    <option value="1440">days</option>
                  </Select>
                </div>
              )}
              {s.type === "send_email" && (
                <div className="space-y-2">
                  <Select value={s.to} onChange={(e) => setStep(i, { ...s, to: e.target.value as "lead" | "team" })} aria-label="Recipient">
                    <option value="lead">To the lead</option>
                    <option value="team">To my team (notification emails in Settings)</option>
                  </Select>
                  <Input placeholder="Subject" value={s.subject} onChange={(e) => setStep(i, { ...s, subject: e.target.value })} aria-label="Subject" />
                  <Textarea rows={4} placeholder="Message" value={s.body} onChange={(e) => setStep(i, { ...s, body: e.target.value })} aria-label="Email body" />
                </div>
              )}
              {s.type === "send_whatsapp" && (
                <div className="space-y-2">
                  {!whatsappEnabled && <p className="text-xs text-amber-700">WhatsApp requires the Growth plan or higher.</p>}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <Input placeholder="Approved template name" value={s.templateName} onChange={(e) => setStep(i, { ...s, templateName: e.target.value.trim() })} aria-label="Template name" />
                    <Input placeholder="Language code (en, hi)" value={s.languageCode} onChange={(e) => setStep(i, { ...s, languageCode: e.target.value.trim() })} aria-label="Language" />
                  </div>
                  <Input placeholder="Template variables, comma separated: {{lead.name}}, {{business.name}}" value={s.params.join(", ")}
                    onChange={(e) => setStep(i, { ...s, params: e.target.value.split(",").map((x) => x.trim()).filter(Boolean) })} aria-label="Template variables" />
                </div>
              )}
              {s.type === "update_status" && (
                <Select value={s.status} onChange={(e) => setStep(i, { ...s, status: e.target.value as typeof s.status })} aria-label="New status">
                  {LEAD_STATUSES.map((st) => (
                    <option key={st} value={st}>{LEAD_STATUS_LABELS[st]}</option>
                  ))}
                </Select>
              )}
              {s.type === "add_note" && (
                <Input placeholder="Note text" value={s.body} onChange={(e) => setStep(i, { ...s, body: e.target.value })} aria-label="Note" />
              )}
            </li>
          ))}
        </ol>
        <div className="mt-3 flex flex-wrap gap-2">
          {(Object.keys(BLANK_STEP) as WorkflowStep["type"][]).map((t) => (
            <Button key={t} size="sm" variant="outline" onClick={() => setWf({ ...wf, steps: [...wf.steps, BLANK_STEP[t]] })}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> {STEP_LABELS[t]}
            </Button>
          ))}
        </div>
      </div>

      <Checkbox label="Active" checked={wf.isActive} onChange={(e) => setWf({ ...wf, isActive: e.target.checked })} />

      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        <Button onClick={save} loading={saving}>Save workflow</Button>
      </div>
    </div>
  );
}
