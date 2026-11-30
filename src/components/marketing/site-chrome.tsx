import Link from "next/link";
import { Bot } from "lucide-react";
import { APP_NAME } from "@/lib/utils";
import { buttonClass } from "@/components/ui/button";

export function Logo({ className = "" }: { className?: string }) {
  return (
    <Link href="/" className={`flex items-center gap-2 font-semibold text-slate-900 ${className}`}>
      <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-brand-500 to-violet-600 text-white shadow-sm">
        <Bot className="h-5 w-5" aria-hidden />
      </span>
      <span className="text-lg tracking-tight">{APP_NAME}</span>
    </Link>
  );
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-slate-200/70 bg-white/80 backdrop-blur">
      <div className="container-page flex h-16 items-center justify-between">
        <Logo />
        <nav className="hidden items-center gap-7 text-sm font-medium text-slate-600 md:flex" aria-label="Main">
          <Link href="/#features" className="hover:text-slate-900">Features</Link>
          <Link href="/#tour" className="hover:text-slate-900">Product tour</Link>
          <Link href="/#how-it-works" className="hover:text-slate-900">How it works</Link>
          <Link href="/pricing" className="hover:text-slate-900">Pricing</Link>
          <Link href="/contact" className="hover:text-slate-900">Contact</Link>
        </nav>
        <div className="flex items-center gap-2">
          <Link href="/login" className={buttonClass("ghost", "sm")}>Sign in</Link>
          <Link href="/register" className={buttonClass("primary", "sm")}>Start free trial</Link>
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="container-page grid gap-8 py-12 sm:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-3">
          <Logo />
          <p className="max-w-xs text-sm text-slate-500">
            AI-powered customer conversations, lead management and follow-up automation for growing Indian businesses.
          </p>
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Product</h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li><Link href="/#features" className="hover:text-slate-900">Features</Link></li>
            <li><Link href="/pricing" className="hover:text-slate-900">Pricing</Link></li>
            <li><Link href="/register" className="hover:text-slate-900">Free trial</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Company</h3>
          <ul className="mt-3 space-y-2 text-sm text-slate-600">
            <li><Link href="/contact" className="hover:text-slate-900">Contact sales</Link></li>
            <li><Link href="/privacy" className="hover:text-slate-900">Privacy policy</Link></li>
            <li><Link href="/terms" className="hover:text-slate-900">Terms of service</Link></li>
          </ul>
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-900">Data & security</h3>
          <p className="mt-3 text-sm text-slate-600">
            Tenant-isolated data, encrypted connections and audit logs. Your documents are never used to train AI models.
          </p>
        </div>
      </div>
      <div className="border-t border-slate-100 py-5 text-center text-xs text-slate-500">
        © {new Date().getFullYear()} {APP_NAME}. All rights reserved.
      </div>
    </footer>
  );
}
