"use client";

import { useState } from "react";
import Image from "next/image";
import { BarChart3, CalendarDays, Inbox, Kanban } from "lucide-react";
import { cn } from "@/lib/utils";

const TABS = [
  {
    key: "inbox",
    icon: Inbox,
    label: "WhatsApp & web inbox",
    title: "Every conversation in one inbox",
    body: "The AI answers WhatsApp and website visitors from your documents. When a customer needs a person, it flags the chat. Your team takes over with one click and replies from the same screen.",
    src: "/product/inbox.png",
  },
  {
    key: "dashboard",
    icon: BarChart3,
    label: "Dashboard",
    title: "Know where your business comes from",
    body: "New leads, win rate, open pipeline value in ₹ and lead sources: the numbers that matter to an owner, at a glance.",
    src: "/product/dashboard.png",
  },
  {
    key: "pipeline",
    icon: Kanban,
    label: "Pipeline",
    title: "Never lose track of a lead",
    body: "Drag leads from New to Won. Calls, notes, WhatsApp messages and automated emails all appear on one timeline.",
    src: "/product/pipeline.png",
  },
  {
    key: "appointments",
    icon: CalendarDays,
    label: "Appointments",
    title: "Bookings with automatic reminders",
    body: "Book from any lead. Customers get a reminder 24 hours before by email and WhatsApp, so fewer people miss their slot.",
    src: "/product/appointments.png",
  },
] as const;

export function ProductTour() {
  const [active, setActive] = useState<(typeof TABS)[number]["key"]>("inbox");
  const tab = TABS.find((t) => t.key === active)!;
  return (
    <div>
      <div className="flex flex-wrap justify-center gap-2" role="tablist" aria-label="Product tour">
        {TABS.map(({ key, icon: Icon, label }) => (
          <button
            key={key}
            role="tab"
            aria-selected={active === key}
            onClick={() => setActive(key)}
            className={cn(
              "inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium transition",
              active === key ? "border-brand-600 bg-brand-600 text-white shadow-sm" : "border-slate-200 bg-white text-slate-700 hover:border-brand-300",
            )}
          >
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </button>
        ))}
      </div>
      <div className="mt-8 grid items-center gap-10 lg:grid-cols-[1fr_2fr]">
        <div>
          <h3 className="text-2xl font-bold tracking-tight text-slate-900">{tab.title}</h3>
          <p className="mt-3 text-base leading-7 text-slate-600">{tab.body}</p>
          <p className="mt-4 text-xs text-slate-400">Real product screens with sample data.</p>
        </div>
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl shadow-brand-900/10">
          <div className="flex items-center gap-1.5 border-b border-slate-100 bg-slate-50 px-4 py-2.5" aria-hidden>
            <span className="h-2.5 w-2.5 rounded-full bg-red-300" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-300" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-300" />
          </div>
          <Image
            key={tab.src}
            src={tab.src}
            alt={`${tab.label} screen`}
            width={1366}
            height={860}
            className="animate-fade-in-up aspect-[1366/860] w-full object-cover object-top"
            sizes="(min-width: 1024px) 66vw, 100vw"
            priority={tab.key === "inbox"}
          />
        </div>
      </div>
    </div>
  );
}
