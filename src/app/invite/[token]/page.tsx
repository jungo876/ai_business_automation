import type { Metadata } from "next";
import { Logo } from "@/components/marketing/site-chrome";
import { AcceptInvite } from "./accept-invite";

export const metadata: Metadata = { title: "Join your team", robots: { index: false } };

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-50/60 to-white">
      <div className="container-page flex h-16 items-center">
        <Logo />
      </div>
      <main className="mx-auto max-w-md px-4 pt-10">
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-2xl font-semibold text-slate-900">You&apos;ve been invited</h1>
          <p className="mt-2 text-sm text-slate-500">Accept to join the business workspace with the email you&apos;re signed in with.</p>
          <div className="mt-6">
            <AcceptInvite token={token} />
          </div>
        </div>
      </main>
    </div>
  );
}
