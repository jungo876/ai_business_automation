import { requirePageContext } from "@/server/auth/page";
import { listAppointments } from "@/server/services/appointments";
import { getLead, listLeads } from "@/server/services/leads";
import { listMembers } from "@/server/services/tenants";
import { PageHeader } from "@/components/ui/feedback";
import { AppointmentsView } from "./appointments-view";

/** Last 7 days through the next 60 days. */
function appointmentWindow() {
  const now = Date.now();
  return { from: new Date(now - 7 * 86_400_000), to: new Date(now + 60 * 86_400_000) };
}

export default async function AppointmentsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { actor } = await requirePageContext();
  const { from, to } = appointmentWindow();
  const prefillLeadId = sp.lead && /^[0-9a-f-]{36}$/i.test(sp.lead) ? sp.lead : null;
  const [appointments, leads, members, prefill] = await Promise.all([
    listAppointments(actor, { from, to }),
    listLeads(actor, { limit: 100 }),
    listMembers(actor),
    prefillLeadId ? getLead(actor, prefillLeadId).catch(() => null) : Promise.resolve(null),
  ]);
  const leadOptions = leads.items.map((l) => ({ id: l.id, name: l.name, phone: l.phone }));
  if (prefill && !leadOptions.some((l) => l.id === prefill.lead.id)) {
    leadOptions.unshift({ id: prefill.lead.id, name: prefill.lead.name, phone: prefill.lead.phone });
  }
  return (
    <>
      <PageHeader title="Appointments" description="Bookings with reminders sent automatically 24 hours before (email, plus WhatsApp on Growth and above)." />
      <AppointmentsView
        initial={appointments}
        leads={leadOptions}
        members={members.map((m) => ({ userId: m.userId, name: m.fullName || m.email }))}
        prefillLeadId={prefill ? prefill.lead.id : null}
      />
    </>
  );
}
