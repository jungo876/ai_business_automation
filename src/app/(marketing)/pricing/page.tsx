import type { Metadata } from "next";
import { PricingTable } from "@/components/marketing/pricing";

export const metadata: Metadata = {
  title: "Pricing",
  description: "Simple monthly plans in INR with a 14-day free trial. AI chatbot, lead capture and WhatsApp/email automation.",
};
// Static, regenerated every 5 minutes (plans come from the DB; falls back to defaults).
export const revalidate = 300;

export default function PricingPage() {
  return (
    <section className="container-page py-16 sm:py-24">
      <div className="mx-auto max-w-2xl text-center">
        <h1 className="text-4xl font-bold tracking-tight text-slate-900">Plans that grow with your business</h1>
        <p className="mt-4 text-lg text-slate-600">All prices are per business per month, billed in INR. GST applicable.</p>
      </div>
      <div className="mt-12">
        <PricingTable />
      </div>
      <div className="mx-auto mt-14 max-w-3xl rounded-2xl border border-slate-200 bg-slate-50 p-6 text-sm text-slate-600">
        <h2 className="font-semibold text-slate-900">What counts as an AI reply?</h2>
        <p className="mt-2">
          Each answer the assistant sends to a customer (website widget) or to your team (dashboard assistant) counts as one AI reply.
          Document processing does not count towards this limit. When a limit is reached, the widget keeps capturing leads and invites
          the visitor to leave their contact details.
        </p>
      </div>
    </section>
  );
}
