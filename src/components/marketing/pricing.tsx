import Link from "next/link";
import { Check } from "lucide-react";
import { publicPlans } from "@/server/services/admin";
import { buttonClass } from "@/components/ui/button";
import { formatINR, formatNumber } from "@/lib/utils";
import { logger } from "@/server/observability/logger";

interface PlanView {
  id: string;
  name: string;
  description: string;
  price: number;
  limits: Record<string, unknown>;
  features: string[];
}

// Shown only if the database is unreachable, so the marketing page never breaks.
const FALLBACK: PlanView[] = [
  { id: "starter", name: "Starter", description: "For solo founders and small shops.", price: 1999, limits: { ai_messages_per_month: 1000, leads_per_month: 500 }, features: ["Website chatbot trained on your documents", "Lead capture forms", "3 follow-up workflows", "Email notifications"] },
  { id: "growth", name: "Growth", description: "For growing teams that want WhatsApp.", price: 4999, limits: { ai_messages_per_month: 6000, leads_per_month: 3000 }, features: ["Everything in Starter", "WhatsApp follow-ups", "15 workflows", "Team members & roles"] },
  { id: "pro", name: "Pro", description: "For established, high-volume businesses.", price: 9999, limits: { ai_messages_per_month: 25000, leads_per_month: 15000 }, features: ["Everything in Growth", "Priority support", "50 workflows", "Higher AI limits"] },
];

async function loadPlans(): Promise<PlanView[]> {
  try {
    const rows = await publicPlans();
    if (!rows.length) return FALLBACK;
    return rows.map((r) => ({ id: r.id, name: r.name, description: r.description, price: r.price_inr_monthly, limits: r.limits, features: r.features }));
  } catch (err) {
    logger.warn({ err: (err as Error).message }, "pricing_plans_unavailable_using_fallback");
    return FALLBACK;
  }
}

export async function PricingTable() {
  const plans = await loadPlans();
  return (
    <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-4">
      {plans.map((p) => {
        const featured = p.id === "growth";
        const lim = p.limits as { ai_messages_per_month?: number | null; leads_per_month?: number | null };
        return (
          <div
            key={p.id}
            className={`relative flex flex-col rounded-2xl border bg-white p-6 shadow-sm ${featured ? "border-brand-500 ring-2 ring-brand-500" : "border-slate-200"}`}
          >
            {featured && (
              <span className="absolute -top-3 left-6 rounded-full bg-brand-600 px-3 py-0.5 text-xs font-semibold text-white">Most popular</span>
            )}
            <h3 className="text-lg font-semibold text-slate-900">{p.name}</h3>
            <p className="mt-1 min-h-10 text-sm text-slate-500">{p.description}</p>
            <p className="mt-5">
              {p.price > 0 ? (
                <>
                  <span className="text-3xl font-bold tracking-tight text-slate-900">{formatINR(p.price)}</span>
                  <span className="text-sm text-slate-500"> /month + GST</span>
                </>
              ) : (
                <span className="text-3xl font-bold tracking-tight text-slate-900">Custom</span>
              )}
            </p>
            <p className="mt-2 text-xs text-slate-500">
              {lim.ai_messages_per_month == null ? "Unlimited" : formatNumber(lim.ai_messages_per_month)} AI replies ·{" "}
              {lim.leads_per_month == null ? "unlimited" : formatNumber(lim.leads_per_month)} leads / month
            </p>
            <ul className="mt-5 flex-1 space-y-2.5 text-sm text-slate-700">
              {p.features.map((f) => (
                <li key={f} className="flex gap-2">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-brand-600" aria-hidden />
                  {f}
                </li>
              ))}
            </ul>
            <Link
              href={p.price > 0 ? `/register?plan=${p.id}` : `/contact?plan=${p.id}`}
              className={buttonClass(featured ? "primary" : "outline", "md", "mt-6 w-full")}
            >
              {p.price > 0 ? "Start 14-day free trial" : "Talk to sales"}
            </Link>
          </div>
        );
      })}
    </div>
  );
}
