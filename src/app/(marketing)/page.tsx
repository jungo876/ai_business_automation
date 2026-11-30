import Link from "next/link";
import {
  ArrowRight,
  BarChart3,
  Bot,
  FileText,
  Kanban,
  MessageCircle,
  ShieldCheck,
  Sparkles,
  Workflow,
  Zap,
  CalendarDays,
  Stethoscope,
  GraduationCap,
  Building2,
  ShoppingBag,
  Plane,
  Wrench,
} from "lucide-react";
import { buttonClass } from "@/components/ui/button";
import { PricingTable } from "@/components/marketing/pricing";
import { ProductTour } from "@/components/marketing/product-tour";
import { APP_NAME } from "@/lib/utils";

// Static, regenerated every 5 minutes (plans come from the DB; falls back to defaults).
export const revalidate = 300;

const features = [
  { icon: Bot, title: "AI chatbot trained on your business", body: "Upload price lists, FAQs, brochures and policies. The assistant answers customers 24×7 using only your documents — and shows its sources." },
  { icon: MessageCircle, title: "WhatsApp AI + team inbox", body: "Customers message your WhatsApp number and get instant answers. Your team sees every chat in one inbox and can take over at any moment." },
  { icon: Zap, title: "Instant lead capture", body: "Website forms, chats and WhatsApp messages become leads automatically, with duplicate detection and spam protection built in." },
  { icon: Workflow, title: "Follow-up automation", body: "Send a welcome email in seconds, a WhatsApp reminder after a day, and alert your team — without lifting a finger." },
  { icon: Kanban, title: "Simple sales pipeline", body: "Drag leads from New to Won. Notes, calls and every automated message appear on one timeline." },
  { icon: CalendarDays, title: "Appointments & reminders", body: "Book from any lead. Customers get a reminder the day before, so fewer people miss their slot." },
  { icon: BarChart3, title: "Clear analytics", body: "See where leads come from, how many convert and how much revenue is in your pipeline, at a glance." },
  { icon: ShieldCheck, title: "Secure by design", body: "Every business's data is isolated at the database level, all actions are audit-logged and your data is never used to train models." },
];

const steps = [
  { n: "1", title: "Upload your documents", body: "PDF, Word, text or CSV — menus, price lists, FAQs, policies." },
  { n: "2", title: "Add one line to your website", body: "Paste the embed code. Your branded assistant goes live instantly." },
  { n: "3", title: "Watch leads roll in", body: "Conversations turn into leads and follow-ups run automatically." },
];

const industries = [
  { icon: Stethoscope, label: "Clinics & diagnostics" },
  { icon: GraduationCap, label: "Coaching institutes" },
  { icon: Building2, label: "Real estate" },
  { icon: ShoppingBag, label: "Retail & D2C" },
  { icon: Plane, label: "Travel agencies" },
  { icon: Wrench, label: "Home services" },
];

const faqs = [
  { q: "Does the chatbot make things up?", a: "It is instructed to answer only from the documents you upload and to cite them. When the answer isn't in your documents it says so and offers to connect the customer with your team, capturing their details as a lead." },
  { q: "Which languages does it support?", a: "It replies in the customer's language, including English, Hindi and Hinglish. Quality depends on the AI model you configure." },
  { q: "Do I need a WhatsApp Business API account?", a: "Email follow-ups work out of the box. WhatsApp follow-ups use the official Meta WhatsApp Cloud API with your own approved templates, available on the Growth plan and above." },
  { q: "Is my data safe?", a: "Each business's data is separated with database-level row security, connections are encrypted, actions are audit-logged and you can delete documents at any time." },
  { q: "Can I try it before paying?", a: "Yes — every plan starts with a 14-day free trial. No card required to start." },
];

export default function LandingPage() {
  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden">
        <div className="absolute inset-0 -z-10 bg-[radial-gradient(60%_50%_at_50%_0%,#e0e7ff_0%,transparent_70%)]" />
        <div className="container-page grid items-center gap-12 py-16 sm:py-24 lg:grid-cols-2">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700">
              <Sparkles className="h-3.5 w-3.5" aria-hidden /> Built for Indian small & medium businesses
            </span>
            <h1 className="mt-5 text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl lg:text-6xl">
              Answer every customer. <span className="bg-gradient-to-r from-brand-600 to-violet-600 bg-clip-text text-transparent">Follow up on every lead.</span>
            </h1>
            <p className="mt-5 max-w-xl text-lg text-slate-600">
              {APP_NAME} gives your business an AI assistant trained on your own documents, captures every enquiry as a lead and
              sends timely email & WhatsApp follow-ups automatically.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/register" className={buttonClass("primary", "lg")}>
                Start free trial <ArrowRight className="h-4 w-4" aria-hidden />
              </Link>
              <Link href="/contact" className={buttonClass("outline", "lg")}>Book a demo</Link>
            </div>
            <p className="mt-4 text-sm text-slate-500">14-day free trial · No credit card · Setup in 10 minutes</p>
          </div>

          {/* Product illustration (static mock, not real customer data) */}
          <div className="relative" aria-hidden>
            <div className="absolute -inset-4 -z-10 rounded-3xl bg-gradient-to-tr from-brand-200/60 to-violet-200/60 blur-2xl" />
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xl">
              <div className="flex items-center gap-3 border-b border-slate-100 pb-3">
                <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand-600 text-white"><MessageCircle className="h-5 w-5" /></span>
                <div>
                  <p className="text-sm font-semibold">Demo Dental Clinic · Assistant</p>
                  <p className="text-xs text-emerald-600">Online · replies instantly</p>
                </div>
              </div>
              <div className="space-y-3 py-4 text-sm">
                <div className="ml-auto max-w-[80%] rounded-2xl rounded-br-sm bg-brand-600 px-3 py-2 text-white">Teeth cleaning ka price kya hai? Sunday open hai?</div>
                <div className="max-w-[85%] rounded-2xl rounded-bl-sm bg-slate-100 px-3 py-2 text-slate-800">
                  Scaling & polishing costs ₹1,200 [1]. We&apos;re open Sunday 10am–2pm [2]. Would you like to book a slot?
                  <div className="mt-2 flex gap-1.5 text-[11px] text-slate-500">
                    <span className="flex items-center gap-1 rounded bg-white px-1.5 py-0.5 ring-1 ring-slate-200"><FileText className="h-3 w-3" />[1] Price list.pdf</span>
                    <span className="flex items-center gap-1 rounded bg-white px-1.5 py-0.5 ring-1 ring-slate-200"><FileText className="h-3 w-3" />[2] Timings.docx</span>
                  </div>
                </div>
                <div className="ml-auto max-w-[80%] rounded-2xl rounded-br-sm bg-brand-600 px-3 py-2 text-white">Yes please, 9876543210</div>
              </div>
              <div className="flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
                <span className="font-medium">✓ New lead captured · WhatsApp follow-up scheduled</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Industries */}
      <section className="border-y border-slate-100 bg-slate-50/60 py-10">
        <div className="container-page">
          <p className="text-center text-sm font-medium text-slate-500">Designed for businesses that live on enquiries</p>
          <ul className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {industries.map(({ icon: Icon, label }) => (
              <li key={label} className="flex items-center justify-center gap-2 text-sm text-slate-600">
                <Icon className="h-4 w-4 text-brand-600" aria-hidden /> {label}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Features */}
      <section id="features" className="container-page scroll-mt-20 py-20">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Everything you need to turn enquiries into customers</h2>
          <p className="mt-4 text-lg text-slate-600">One platform replaces the missed calls, forgotten follow-ups and scattered spreadsheets.</p>
        </div>
        <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {features.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm transition hover:shadow-md">
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-50 text-brand-600"><Icon className="h-5 w-5" aria-hidden /></span>
              <h3 className="mt-4 text-base font-semibold text-slate-900">{title}</h3>
              <p className="mt-2 text-sm leading-6 text-slate-600">{body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Product tour (real screens) */}
      <section id="tour" className="scroll-mt-20 border-t border-slate-100 bg-gradient-to-b from-white to-brand-50/40 py-20">
        <div className="container-page">
          <div className="mx-auto mb-10 max-w-2xl text-center">
            <h2 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">See it in action</h2>
            <p className="mt-4 text-lg text-slate-600">One simple dashboard for your whole team, on desktop or phone.</p>
          </div>
          <ProductTour />
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" className="scroll-mt-20 bg-ink-950 py-20 text-white">
        <div className="container-page">
          <h2 className="text-center text-3xl font-bold tracking-tight sm:text-4xl">Live in three simple steps</h2>
          <div className="mt-12 grid gap-8 md:grid-cols-3">
            {steps.map((s) => (
              <div key={s.n} className="rounded-2xl border border-white/10 bg-white/5 p-6">
                <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-500 text-lg font-bold">{s.n}</span>
                <h3 className="mt-4 text-lg font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm text-slate-300">{s.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="container-page scroll-mt-20 py-20">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">Simple pricing in rupees</h2>
          <p className="mt-4 text-lg text-slate-600">Start free for 14 days. Upgrade, downgrade or cancel anytime.</p>
        </div>
        <div className="mt-12">
          <PricingTable />
        </div>
      </section>

      {/* FAQ */}
      <section className="border-t border-slate-100 bg-slate-50/60 py-20">
        <div className="container-page max-w-3xl">
          <h2 className="text-center text-3xl font-bold tracking-tight text-slate-900">Frequently asked questions</h2>
          <div className="mt-10 divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white">
            {faqs.map((f) => (
              <details key={f.q} className="group px-6 py-4">
                <summary className="flex cursor-pointer list-none items-center justify-between font-medium text-slate-900">
                  {f.q}
                  <span className="ml-4 text-slate-400 transition group-open:rotate-45">+</span>
                </summary>
                <p className="mt-3 text-sm leading-6 text-slate-600">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="container-page py-20">
        <div className="rounded-3xl bg-gradient-to-r from-brand-600 to-violet-600 px-8 py-14 text-center text-white shadow-xl">
          <h2 className="text-3xl font-bold tracking-tight">Never miss another enquiry</h2>
          <p className="mx-auto mt-3 max-w-xl text-brand-100">Set up your AI assistant today and let automation handle the follow-ups.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/register" className={buttonClass("secondary", "lg", "bg-white text-brand-700 hover:bg-brand-50")}>Start free trial</Link>
            <Link href="/contact" className={buttonClass("outline", "lg", "border-white/40 bg-transparent text-white hover:bg-white/10")}>Talk to us</Link>
          </div>
        </div>
      </section>
    </>
  );
}
