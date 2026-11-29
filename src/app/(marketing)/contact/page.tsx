import type { Metadata } from "next";
import { Suspense } from "react";
import { Mail, MessageSquare, Clock } from "lucide-react";
import { ContactForm } from "./contact-form";

export const metadata: Metadata = {
  title: "Contact sales",
  description: "Book a demo or ask us anything about AI chatbots, lead management and automation for your business.",
};

export default function ContactPage() {
  const support = process.env.NEXT_PUBLIC_SUPPORT_EMAIL ?? "support@example.com";
  return (
    <section className="container-page grid gap-12 py-16 sm:py-24 lg:grid-cols-2">
      <div>
        <h1 className="text-4xl font-bold tracking-tight text-slate-900">Let&apos;s talk about your business</h1>
        <p className="mt-4 text-lg text-slate-600">
          Tell us what you do and how customers reach you today. We&apos;ll show you how an AI assistant and automated follow-ups would work for you.
        </p>
        <ul className="mt-8 space-y-4 text-sm text-slate-600">
          <li className="flex gap-3"><MessageSquare className="h-5 w-5 text-brand-600" aria-hidden /> Free 20-minute product walkthrough</li>
          <li className="flex gap-3"><Clock className="h-5 w-5 text-brand-600" aria-hidden /> We reply within one business day</li>
          <li className="flex gap-3"><Mail className="h-5 w-5 text-brand-600" aria-hidden /> Or email us at <a className="font-medium text-brand-700 underline" href={`mailto:${support}`}>{support}</a></li>
        </ul>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
        <Suspense>
          <ContactForm />
        </Suspense>
      </div>
    </section>
  );
}
