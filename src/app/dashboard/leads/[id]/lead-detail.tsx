"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Bot,
  Building2,
  CalendarDays,
  CheckCircle2,
  Mail,
  MessageCircle,
  Pencil,
  Phone,
  StickyNote,
  Trash2,
  UserCheck,
  Workflow,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Badge, EmptyState } from "@/components/ui/feedback";
import { Select, Textarea } from "@/components/ui/form";
import { useToast } from "@/components/ui/toast";
import { LeadForm, type MemberOption } from "@/components/dashboard/lead-form";
import { SourceBadge, StatusBadge } from "@/components/dashboard/lead-badges";
import { api, ApiError } from "@/lib/api-client";
import { formatDateTime, formatINR, timeAgo } from "@/lib/utils";
import { LEAD_STATUSES, LEAD_STATUS_LABELS, type Activity, type Lead, type LeadStatus } from "@/lib/types";

const ACTIVITY_ICON: Record<string, typeof StickyNote> = {
  note: StickyNote,
  call: Phone,
  meeting: UserCheck,
  email_sent: Mail,
  email_failed: Mail,
  whatsapp_sent: MessageCircle,
  whatsapp_failed: MessageCircle,
  workflow: Workflow,
  chat: Bot,
  converted: CheckCircle2,
  appointment: CalendarDays,
  whatsapp_received: MessageCircle,
  imported: StickyNote,
};

export function LeadDetail({
  lead: initialLead,
  activities: initialActivities,
  members,
  canDelete,
}: {
  lead: Lead;
  activities: Activity[];
  members: MemberOption[];
  canDelete: boolean;
}) {
  const router = useRouter();
  const toast = useToast();
  const [lead, setLead] = useState(initialLead);
  const [activities, setActivities] = useState(initialActivities);
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteType, setNoteType] = useState<"note" | "call" | "meeting">("note");

  async function refresh() {
    const d = await api<{ lead: Lead; activities: Activity[] }>(`/leads/${lead.id}`);
    setLead(d.lead);
    setActivities(d.activities);
  }

  async function changeStatus(status: LeadStatus) {
    if (status === lead.status) return;
    setBusy("status");
    try {
      await api(`/leads/${lead.id}`, { method: "PATCH", body: { status } });
      await refresh();
      toast(`Status changed to ${LEAD_STATUS_LABELS[status]}`);
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not update status", "error");
    } finally {
      setBusy(null);
    }
  }

  async function addNote(e: FormEvent) {
    e.preventDefault();
    if (!note.trim()) return;
    setBusy("note");
    try {
      const res = await api<{ activities: Activity[] }>(`/leads/${lead.id}/notes`, { body: { type: noteType, body: note } });
      setActivities(res.activities);
      setNote("");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not add note", "error");
    } finally {
      setBusy(null);
    }
  }

  async function convert() {
    setBusy("convert");
    try {
      await api(`/leads/${lead.id}/convert`, { body: {} });
      await refresh();
      toast("Converted to customer");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not convert", "error");
    } finally {
      setBusy(null);
    }
  }

  async function remove() {
    setBusy("delete");
    try {
      await api(`/leads/${lead.id}`, { method: "DELETE" });
      toast("Lead deleted");
      router.push("/dashboard/leads");
    } catch (err) {
      toast(err instanceof ApiError ? err.message : "Could not delete", "error");
      setBusy(null);
    }
  }

  return (
    <>
      <Link href="/dashboard/leads" className="mb-4 inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" aria-hidden /> All leads
      </Link>

      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">{lead.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <StatusBadge status={lead.status} />
            <SourceBadge source={lead.source} />
            {lead.tags.map((t) => (
              <Badge key={t} tone="violet">#{t}</Badge>
            ))}
            <span className="text-xs text-slate-500">Added {timeAgo(lead.createdAt)}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Select
            value={lead.status}
            onChange={(e) => changeStatus(e.target.value as LeadStatus)}
            disabled={busy === "status"}
            className="w-40"
            aria-label="Change status"
          >
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>{LEAD_STATUS_LABELS[s]}</option>
            ))}
          </Select>
          <Link href={`/dashboard/appointments?lead=${lead.id}`} className="inline-flex h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 text-sm font-medium text-slate-700 hover:bg-slate-50">
            <CalendarDays className="h-4 w-4" aria-hidden /> Book appointment
          </Link>
          <Button variant="outline" onClick={() => setEditing(true)}>
            <Pencil className="h-4 w-4" aria-hidden /> Edit
          </Button>
          {!lead.customerId ? (
            <Button onClick={convert} loading={busy === "convert"}>
              <CheckCircle2 className="h-4 w-4" aria-hidden /> Convert to customer
            </Button>
          ) : (
            <Link href="/dashboard/customers" className="inline-flex h-10 items-center rounded-lg bg-emerald-50 px-4 text-sm font-medium text-emerald-700">
              ✓ Customer
            </Link>
          )}
          {canDelete && (
            <Button variant="ghost" onClick={() => setConfirmDelete(true)} aria-label="Delete lead">
              <Trash2 className="h-4 w-4 text-red-500" />
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Contact details" />
          <CardBody className="space-y-3 text-sm">
            {lead.phone && (
              <p className="flex items-center gap-2">
                <Phone className="h-4 w-4 text-slate-400" aria-hidden />
                <a className="text-brand-700 hover:underline" href={`tel:${lead.phone}`}>{lead.phone}</a>
                <a
                  className="ml-auto text-xs font-medium text-emerald-700 hover:underline"
                  href={`https://wa.me/${lead.phone.replace(/^\+/, "")}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  WhatsApp
                </a>
              </p>
            )}
            {lead.email && (
              <p className="flex items-center gap-2">
                <Mail className="h-4 w-4 text-slate-400" aria-hidden />
                <a className="truncate text-brand-700 hover:underline" href={`mailto:${lead.email}`}>{lead.email}</a>
              </p>
            )}
            {lead.company && (
              <p className="flex items-center gap-2">
                <Building2 className="h-4 w-4 text-slate-400" aria-hidden /> {lead.company}
              </p>
            )}
            <dl className="grid grid-cols-2 gap-3 border-t border-slate-100 pt-3">
              <div>
                <dt className="text-xs text-slate-500">Deal value</dt>
                <dd className="font-medium">{formatINR(lead.dealValue)}</dd>
              </div>
              <div>
                <dt className="text-xs text-slate-500">Assigned to</dt>
                <dd className="font-medium">{lead.assigneeName ?? "Unassigned"}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-xs text-slate-500">Marketing consent</dt>
                <dd>{lead.consentMarketing ? "Yes" : "No"}</dd>
              </div>
            </dl>
            {lead.message && (
              <div className="border-t border-slate-100 pt-3">
                <p className="text-xs text-slate-500">Message</p>
                <p className="mt-1 whitespace-pre-wrap text-slate-700">{lead.message}</p>
              </div>
            )}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Activity" description="Notes, calls, status changes and automated messages" />
          <CardBody>
            <form onSubmit={addNote} className="mb-6 space-y-2">
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note about a call, meeting or next step…" rows={3} aria-label="Note" maxLength={5000} />
              <div className="flex items-center justify-between gap-2">
                <Select value={noteType} onChange={(e) => setNoteType(e.target.value as typeof noteType)} className="w-36" aria-label="Note type">
                  <option value="note">Note</option>
                  <option value="call">Call</option>
                  <option value="meeting">Meeting</option>
                </Select>
                <Button type="submit" loading={busy === "note"} disabled={!note.trim()}>Add</Button>
              </div>
            </form>

            {activities.length === 0 ? (
              <EmptyState title="No activity yet" />
            ) : (
              <ol className="relative space-y-5 border-l border-slate-200 pl-6">
                {activities.map((a) => {
                  const Icon = ACTIVITY_ICON[a.type] ?? StickyNote;
                  const failed = a.type.endsWith("_failed");
                  return (
                    <li key={a.id} className="relative">
                      <span className={`absolute -left-[33px] flex h-6 w-6 items-center justify-center rounded-full ring-4 ring-white ${failed ? "bg-red-100 text-red-600" : "bg-slate-100 text-slate-500"}`}>
                        <Icon className="h-3.5 w-3.5" aria-hidden />
                      </span>
                      <p className="whitespace-pre-wrap text-sm text-slate-800">{a.body || a.type.replace(/_/g, " ")}</p>
                      <p className="mt-0.5 text-xs text-slate-400">
                        {a.actorName ?? (a.type === "workflow" || a.type.startsWith("email") || a.type.startsWith("whatsapp") ? "Automation" : "System")} ·{" "}
                        <time dateTime={a.createdAt} title={formatDateTime(a.createdAt)}>{timeAgo(a.createdAt)}</time>
                      </p>
                    </li>
                  );
                })}
              </ol>
            )}
          </CardBody>
        </Card>
      </div>

      <Dialog open={editing} onClose={() => setEditing(false)} title="Edit lead" size="lg">
        <LeadForm
          lead={lead}
          members={members}
          onCancel={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            await refresh();
            toast("Lead updated");
          }}
        />
      </Dialog>

      <Dialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete this lead?"
        description="The lead will be removed from your lists and pipeline. This is recorded in the activity log."
        size="sm"
        footer={
          <>
            <Button variant="outline" onClick={() => setConfirmDelete(false)}>Cancel</Button>
            <Button variant="danger" onClick={remove} loading={busy === "delete"}>Delete lead</Button>
          </>
        }
      >
        <p className="text-sm text-slate-600">Lead: <strong>{lead.name}</strong></p>
      </Dialog>
    </>
  );
}
