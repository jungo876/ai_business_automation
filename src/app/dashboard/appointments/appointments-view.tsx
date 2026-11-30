"use client";

import { useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { CalendarDays, Clock, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Badge, EmptyState } from "@/components/ui/feedback";
import { Field, FormError, Input, Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { api, ApiError } from "@/lib/api-client";
import { appointmentSchema, fieldErrors } from "@/lib/validation";

interface Appt {
  id: string;
  leadId: string | null;
  title: string;
  customerName: string;
  customerPhone: string | null;
  customerEmail: string | null;
  startsAt: string;
  durationMinutes: number;
  status: "scheduled" | "completed" | "cancelled" | "no_show";
  notes: string | null;
  assigneeName: string | null;
  reminderSentAt: string | null;
}

/** Appointments that started more than 2 hours ago count as past. */
function cutoffMs(): number {
  return Date.now() - 2 * 3600_000;
}

const STATUS_TONE = { scheduled: "blue", completed: "green", cancelled: "gray", no_show: "red" } as const;
const STATUS_LABEL = { scheduled: "Scheduled", completed: "Completed", cancelled: "Cancelled", no_show: "No-show" } as const;

const dayKey = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));
const dayLabel = (iso: string) => {
  const k = dayKey(iso);
  const today = dayKey(new Date().toISOString());
  const tomorrow = dayKey(new Date(Date.now() + 86_400_000).toISOString());
  const label = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "short" }).format(new Date(iso));
  return k === today ? `Today · ${label}` : k === tomorrow ? `Tomorrow · ${label}` : label;
};
const time = (iso: string) => new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", timeStyle: "short" }).format(new Date(iso));

/** datetime-local value (IST) -> ISO with +05:30 offset. */
function istLocalToIso(v: string): string {
  return `${v}:00+05:30`;
}
function defaultLocal(): string {
  const d = new Date(Date.now() + 86_400_000);
  const ist = new Date(d.getTime() + 330 * 60_000);
  ist.setUTCMinutes(0, 0, 0);
  ist.setUTCHours(11);
  return ist.toISOString().slice(0, 16);
}

export function AppointmentsView({
  initial,
  leads,
  members,
  prefillLeadId,
}: {
  initial: Appt[];
  leads: Array<{ id: string; name: string; phone: string | null }>;
  members: Array<{ userId: string; name: string }>;
  prefillLeadId: string | null;
}) {
  const toast = useToast();
  const [items, setItems] = useState(initial);
  const [open, setOpen] = useState(Boolean(prefillLeadId));
  const [showPast, setShowPast] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const groups = useMemo(() => {
    const now = cutoffMs();
    const list = items
      .filter((a) => showPast || new Date(a.startsAt).getTime() >= now)
      .sort((x, y) => x.startsAt.localeCompare(y.startsAt));
    const map = new Map<string, Appt[]>();
    for (const a of list) {
      const k = dayKey(a.startsAt);
      map.set(k, [...(map.get(k) ?? []), a]);
    }
    return [...map.values()];
  }, [items, showPast]);

  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const local = String(fd.get("startsAt") ?? "");
    const payload = {
      leadId: (fd.get("leadId") as string) || null,
      title: String(fd.get("title") ?? ""),
      customerName: String(fd.get("customerName") ?? ""),
      customerPhone: String(fd.get("customerPhone") ?? ""),
      customerEmail: String(fd.get("customerEmail") ?? ""),
      startsAt: local ? istLocalToIso(local) : "",
      durationMinutes: Number(fd.get("durationMinutes") || 30),
      notes: String(fd.get("notes") ?? ""),
      assignedTo: (fd.get("assignedTo") as string) || null,
    };
    const parsed = appointmentSchema.safeParse(payload);
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setFormError(null);
    setSaving(true);
    try {
      const a = await api<Appt>("/appointments", { body: payload });
      setItems((x) => [...x, a]);
      setOpen(false);
      toast("Appointment booked. A reminder will be sent 24 hours before.");
    } catch (err) {
      if (err instanceof ApiError) {
        setErrors(err.fieldErrors());
        setFormError(err.message);
      } else setFormError("Could not book the appointment");
    } finally {
      setSaving(false);
    }
  }

  async function setStatus(a: Appt, status: Appt["status"]) {
    try {
      const updated = await api<Appt>(`/appointments/${a.id}`, { method: "PATCH", body: { status } });
      setItems((x) => x.map((y) => (y.id === a.id ? updated : y)));
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update", "error");
    }
  }

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} className="h-4 w-4 rounded border-slate-300" />
          Show past appointments (last 7 days)
        </label>
        <Button onClick={() => setOpen(true)}>
          <Plus className="h-4 w-4" aria-hidden /> Book appointment
        </Button>
      </div>

      {groups.length === 0 ? (
        <Card>
          <EmptyState
            icon={<CalendarDays className="h-6 w-6" />}
            title="No upcoming appointments"
            description="Book one from here or from a lead's page. Customers get an automatic reminder the day before."
            action={<Button onClick={() => setOpen(true)}>Book appointment</Button>}
          />
        </Card>
      ) : (
        <div className="space-y-6">
          {groups.map((g) => (
            <section key={g[0].id}>
              <h2 className="mb-2 text-sm font-semibold text-slate-700">{dayLabel(g[0].startsAt)}</h2>
              <Card>
                <ul className="divide-y divide-slate-100">
                  {g.map((a) => (
                    <li key={a.id} className="flex flex-wrap items-center gap-4 px-5 py-3">
                      <div className="flex w-24 shrink-0 items-center gap-1.5 text-sm font-semibold text-slate-900">
                        <Clock className="h-4 w-4 text-slate-400" aria-hidden /> {time(a.startsAt)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-slate-900">
                          {a.title} · {a.leadId ? <Link href={`/dashboard/leads/${a.leadId}`} className="hover:underline">{a.customerName}</Link> : a.customerName}
                        </p>
                        <p className="text-xs text-slate-500">
                          {a.durationMinutes} min{a.customerPhone ? ` · ${a.customerPhone}` : ""}{a.assigneeName ? ` · with ${a.assigneeName}` : ""}
                          {a.reminderSentAt ? " · reminder sent" : ""}
                        </p>
                      </div>
                      <Badge tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Badge>
                      <Select value={a.status} onChange={(e) => setStatus(a, e.target.value as Appt["status"])} className="h-8 w-36 text-xs" aria-label={`Status for ${a.customerName}`}>
                        {(Object.keys(STATUS_LABEL) as Appt["status"][]).map((s) => (
                          <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                        ))}
                      </Select>
                    </li>
                  ))}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} title="Book appointment" size="lg">
        <form onSubmit={create} noValidate className="space-y-4">
          <FormError message={formError} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Lead" htmlFor="ap-lead" hint="Pick a lead to fill in contact details, or enter them below.">
              <Select id="ap-lead" name="leadId" defaultValue={prefillLeadId ?? ""}>
                <option value="">— New customer —</option>
                {leads.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}{l.phone ? ` (${l.phone})` : ""}</option>
                ))}
              </Select>
            </Field>
            <Field label="What for" htmlFor="ap-title" error={errors.title} required>
              <Input id="ap-title" name="title" placeholder="Consultation" defaultValue="Consultation" invalid={!!errors.title} />
            </Field>
            <Field label="Date & time (IST)" htmlFor="ap-start" error={errors.startsAt} required>
              <Input id="ap-start" name="startsAt" type="datetime-local" defaultValue={defaultLocal()} invalid={!!errors.startsAt} />
            </Field>
            <Field label="Duration" htmlFor="ap-dur">
              <Select id="ap-dur" name="durationMinutes" defaultValue="30">
                {[15, 30, 45, 60, 90, 120].map((m) => (
                  <option key={m} value={m}>{m} minutes</option>
                ))}
              </Select>
            </Field>
            <Field label="Customer name (if no lead)" htmlFor="ap-name" error={errors.customerName}>
              <Input id="ap-name" name="customerName" invalid={!!errors.customerName} />
            </Field>
            <Field label="Phone" htmlFor="ap-phone" error={errors.customerPhone}>
              <Input id="ap-phone" name="customerPhone" placeholder="98765 43210" invalid={!!errors.customerPhone} />
            </Field>
            <Field label="Email (for the reminder)" htmlFor="ap-email" error={errors.customerEmail}>
              <Input id="ap-email" name="customerEmail" type="email" invalid={!!errors.customerEmail} />
            </Field>
            <Field label="With" htmlFor="ap-assignee">
              <Select id="ap-assignee" name="assignedTo" defaultValue="">
                <option value="">Anyone</option>
                {members.map((m) => (
                  <option key={m.userId} value={m.userId}>{m.name}</option>
                ))}
              </Select>
            </Field>
            <Field label="Notes" htmlFor="ap-notes" className="sm:col-span-2">
              <Textarea id="ap-notes" name="notes" rows={2} />
            </Field>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" loading={saving}>Book</Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
