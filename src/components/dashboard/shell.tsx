"use client";

import { useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  Bot,
  BookOpen,
  Building2,
  CalendarDays,
  Inbox,
  ChevronDown,
  History,
  Kanban,
  LogOut,
  Menu,
  Settings,
  Shield,
  Users,
  UserSquare2,
  Workflow,
  X,
} from "lucide-react";
import { cn, APP_NAME, initials } from "@/lib/utils";
import { api } from "@/lib/api-client";
import { Badge } from "@/components/ui/feedback";
import { hardNavigate } from "@/lib/navigation";

interface Membership {
  id: string;
  name: string;
  role: string;
  planName: string;
  status: string;
}

export interface ShellProps {
  children: ReactNode;
  user: { email: string | null; name: string };
  tenant: Membership & { trialEndsAt: string | null; trialDaysLeft: number | null };
  memberships: Membership[];
  canManage: boolean;
  isPlatformAdmin: boolean;
}

const NAV = [
  { href: "/dashboard", label: "Overview", icon: BarChart3, exact: true },
  { href: "/dashboard/inbox", label: "Inbox", icon: Inbox, badge: true },
  { href: "/dashboard/leads", label: "Leads", icon: Users },
  { href: "/dashboard/pipeline", label: "Pipeline", icon: Kanban },
  { href: "/dashboard/customers", label: "Customers", icon: UserSquare2 },
  { href: "/dashboard/appointments", label: "Appointments", icon: CalendarDays },
  { href: "/dashboard/assistant", label: "AI assistant", icon: Bot },
  { href: "/dashboard/knowledge", label: "Knowledge base", icon: BookOpen },
  { href: "/dashboard/automations", label: "Automations", icon: Workflow },
  { href: "/dashboard/activity", label: "Activity log", icon: History, manage: true },
  { href: "/dashboard/settings", label: "Settings", icon: Settings },
];

export function DashboardShell({ children, user, tenant, memberships, canManage, isPlatformAdmin }: ShellProps) {
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [inboxCount, setInboxCount] = useState(0);

  // Unread / needs-reply conversations badge (refreshed every 30s).
  useEffect(() => {
    let alive = true;
    const load = () =>
      api<{ unread: number; attention: number }>("/inbox/counts")
        .then((c) => alive && setInboxCount(Math.max(c.unread, c.attention)))
        .catch(() => {});
    void load();
    const t = setInterval(load, 30_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  const trialDays = tenant.trialDaysLeft;

  async function switchTenant(id: string) {
    await api("/tenants/active", { body: { tenantId: id } });
    hardNavigate("/dashboard");
  }

  async function logout() {
    await api("/auth/logout", { body: {} }).catch(() => {});
    hardNavigate("/login");
  }

  const nav = (
    <nav className="flex flex-1 flex-col gap-1 px-3 py-4" aria-label="Dashboard">
      {NAV.filter((n) => !n.manage || canManage).map(({ href, label, icon: Icon, exact, badge }) => {
        const active = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
        return (
          <Link
            key={href}
            href={href}
            onClick={() => setMobileOpen(false)}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors",
              active ? "bg-brand-50 text-brand-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            )}
          >
            <Icon className="h-4.5 w-4.5 shrink-0" aria-hidden />
            <span className="flex-1">{label}</span>
            {badge && inboxCount > 0 && (
              <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white" aria-label={`${inboxCount} conversations need attention`}>
                {inboxCount > 99 ? "99+" : inboxCount}
              </span>
            )}
          </Link>
        );
      })}
      {isPlatformAdmin && (
        <Link
          href="/admin"
          className="mt-4 flex items-center gap-3 rounded-lg border border-dashed border-slate-300 px-3 py-2 text-sm font-medium text-slate-600 hover:bg-slate-100"
        >
          <Shield className="h-4.5 w-4.5" aria-hidden /> Platform admin
        </Link>
      )}
    </nav>
  );

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-16 items-center gap-2 border-b border-slate-200 px-5">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-violet-600 text-white">
          <Bot className="h-5 w-5" aria-hidden />
        </span>
        <span className="font-semibold tracking-tight">{APP_NAME}</span>
      </div>
      <div className="relative px-3 pt-4">
        <button
          onClick={() => setSwitcherOpen((v) => !v)}
          className="flex w-full items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-left hover:bg-slate-50"
          aria-expanded={switcherOpen}
          aria-haspopup="listbox"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-slate-900 text-xs font-semibold text-white">
            {initials(tenant.name)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold text-slate-900">{tenant.name}</span>
            <span className="block truncate text-xs text-slate-500">{tenant.planName} · {tenant.role}</span>
          </span>
          <ChevronDown className="h-4 w-4 text-slate-400" aria-hidden />
        </button>
        {switcherOpen && (
          <div className="absolute inset-x-3 top-full z-20 mt-1 rounded-lg border border-slate-200 bg-white p-1 shadow-lg" role="listbox">
            {memberships.map((m) => (
              <button
                key={m.id}
                role="option"
                aria-selected={m.id === tenant.id}
                onClick={() => (m.id === tenant.id ? setSwitcherOpen(false) : switchTenant(m.id))}
                className={cn("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-100", m.id === tenant.id && "bg-slate-50 font-medium")}
              >
                <Building2 className="h-4 w-4 text-slate-400" aria-hidden />
                <span className="truncate">{m.name}</span>
              </button>
            ))}
            <Link href="/onboarding" className="mt-1 block rounded-md px-2 py-1.5 text-sm text-brand-700 hover:bg-brand-50">
              + Add another business
            </Link>
          </div>
        )}
      </div>
      {nav}
      <div className="border-t border-slate-200 p-3">
        <div className="flex items-center gap-3 rounded-lg px-2 py-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">
            {initials(user.name || user.email || "U")}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium text-slate-900">{user.name || "Account"}</p>
            <p className="truncate text-xs text-slate-500">{user.email}</p>
          </div>
          <button onClick={logout} className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Sign out" title="Sign out">
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 border-r border-slate-200 bg-white lg:block">{sidebar}</aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-white shadow-xl">
            <button onClick={() => setMobileOpen(false)} className="absolute right-3 top-4 rounded-md p-1 text-slate-500" aria-label="Close menu">
              <X className="h-5 w-5" />
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur lg:hidden">
          <button onClick={() => setMobileOpen(true)} className="rounded-md p-1.5 text-slate-600" aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </button>
          <span className="truncate font-semibold">{tenant.name}</span>
        </header>
        {trialDays !== null && (
          <div className="border-b border-amber-200 bg-amber-50 px-4 py-2 text-center text-xs text-amber-900 sm:text-sm">
            Free trial: <strong>{trialDays} day{trialDays === 1 ? "" : "s"}</strong> left.{" "}
            {canManage && <Link href="/contact?plan=growth" className="font-medium underline">Choose a plan</Link>}
          </div>
        )}
        {tenant.status === "past_due" && (
          <div className="border-b border-red-200 bg-red-50 px-4 py-2 text-center text-sm text-red-800">
            Payment overdue. <Badge tone="red">Action needed</Badge> Please contact support to avoid suspension.
          </div>
        )}
        <main className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">{children}</main>
      </div>
    </div>
  );
}
