"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FormError, Input, Select, Textarea } from "@/components/ui/form";
import { api, ApiError, newIdempotencyKey } from "@/lib/api-client";
import { fieldErrors, leadCreateSchema, leadUpdateSchema } from "@/lib/validation";
import { LEAD_SOURCES, LEAD_SOURCE_LABELS, LEAD_STATUSES, LEAD_STATUS_LABELS, type Lead } from "@/lib/types";

export interface MemberOption {
  userId: string;
  name: string;
}

export function LeadForm({
  lead,
  members,
  onSaved,
  onCancel,
}: {
  lead?: Lead;
  members: MemberOption[];
  onSaved: (lead: Lead) => void;
  onCancel: () => void;
}) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // One idempotency key per form instance: double-clicks / retries never create duplicates.
  const [idemKey] = useState(newIdempotencyKey);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const dealRaw = String(fd.get("dealValue") ?? "").trim();
    const payload = {
      name: String(fd.get("name") ?? ""),
      email: String(fd.get("email") ?? ""),
      phone: String(fd.get("phone") ?? ""),
      company: String(fd.get("company") ?? ""),
      message: String(fd.get("message") ?? ""),
      status: String(fd.get("status") ?? "new"),
      ...(lead ? {} : { source: String(fd.get("source") ?? "manual") }),
      dealValue: dealRaw === "" ? null : Number(dealRaw),
      tags: String(fd.get("tags") ?? "")
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      assignedTo: (fd.get("assignedTo") as string) || null,
    };
    const parsed = (lead ? leadUpdateSchema : leadCreateSchema).safeParse(payload);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setFormError(null);
    setLoading(true);
    try {
      const saved = lead
        ? await api<Lead>(`/leads/${lead.id}`, { method: "PATCH", body: payload })
        : await api<Lead>("/leads", { body: payload, idempotencyKey: idemKey });
      onSaved(saved);
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      } else setFormError("Could not save the lead");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4">
      <FormError message={formError} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Name" htmlFor="lf-name" error={errors.name} required className="sm:col-span-2">
          <Input id="lf-name" name="name" defaultValue={lead?.name} autoFocus invalid={!!errors.name} />
        </Field>
        <Field label="Email" htmlFor="lf-email" error={errors.email}>
          <Input id="lf-email" name="email" type="email" defaultValue={lead?.email ?? ""} invalid={!!errors.email} />
        </Field>
        <Field label="Phone" htmlFor="lf-phone" error={errors.phone}>
          <Input id="lf-phone" name="phone" type="tel" defaultValue={lead?.phone ?? ""} placeholder="98765 43210" invalid={!!errors.phone} />
        </Field>
        <Field label="Company" htmlFor="lf-company" error={errors.company}>
          <Input id="lf-company" name="company" defaultValue={lead?.company ?? ""} />
        </Field>
        <Field label="Deal value (₹)" htmlFor="lf-deal" error={errors.dealValue}>
          <Input id="lf-deal" name="dealValue" type="number" min={0} step="1" defaultValue={lead?.dealValue ?? ""} invalid={!!errors.dealValue} />
        </Field>
        <Field label="Status" htmlFor="lf-status">
          <Select id="lf-status" name="status" defaultValue={lead?.status ?? "new"}>
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>{LEAD_STATUS_LABELS[s]}</option>
            ))}
          </Select>
        </Field>
        {!lead && (
          <Field label="Source" htmlFor="lf-source">
            <Select id="lf-source" name="source" defaultValue="manual">
              {LEAD_SOURCES.map((s) => (
                <option key={s} value={s}>{LEAD_SOURCE_LABELS[s]}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Assigned to" htmlFor="lf-assignee">
          <Select id="lf-assignee" name="assignedTo" defaultValue={lead?.assignedTo ?? ""}>
            <option value="">Unassigned</option>
            {members.map((m) => (
              <option key={m.userId} value={m.userId}>{m.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Tags" htmlFor="lf-tags" hint="Comma separated, e.g. vip, follow-up" className="sm:col-span-2">
          <Input id="lf-tags" name="tags" defaultValue={lead?.tags.join(", ") ?? ""} />
        </Field>
        <Field label="Message / requirement" htmlFor="lf-message" error={errors.message} className="sm:col-span-2">
          <Textarea id="lf-message" name="message" rows={3} defaultValue={lead?.message ?? ""} />
        </Field>
      </div>
      <div className="flex justify-end gap-2 pt-2">
        <Button variant="outline" onClick={onCancel}>Cancel</Button>
        <Button type="submit" loading={loading}>{lead ? "Save changes" : "Add lead"}</Button>
      </div>
    </form>
  );
}
