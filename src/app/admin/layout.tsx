import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { Shield } from "lucide-react";
import { requirePlatformAdminPage } from "@/server/auth/page";
import { APP_NAME } from "@/lib/utils";

export const metadata: Metadata = { title: "Platform admin", robots: { index: false } };
export const dynamic = "force-dynamic";

const NAV = [
  { href: "/admin", label: "Operations" },
  { href: "/admin/tenants", label: "Businesses" },
  { href: "/admin/plans", label: "Plans" },
  { href: "/admin/enquiries", label: "Enquiries" },
  { href: "/admin/audit", label: "Audit log" },
];

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requirePlatformAdminPage();
  return (
    <div className="min-h-screen bg-slate-50">
      <header className="border-b border-slate-800 bg-slate-900 text-white">
        <div className="container-page flex h-14 items-center justify-between gap-4">
          <div className="flex items-center gap-2 font-semibold">
            <Shield className="h-5 w-5 text-brand-300" aria-hidden /> {APP_NAME} · Platform admin
          </div>
          <Link href="/dashboard" className="text-sm text-slate-300 hover:text-white">Back to dashboard</Link>
        </div>
        <nav className="container-page flex gap-1 overflow-x-auto" aria-label="Admin">
          {NAV.map((n) => (
            <Link key={n.href} href={n.href} className="whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-slate-300 hover:border-slate-500 hover:text-white">
              {n.label}
            </Link>
          ))}
        </nav>
      </header>
      <main className="container-page py-8">{children}</main>
    </div>
  );
}
