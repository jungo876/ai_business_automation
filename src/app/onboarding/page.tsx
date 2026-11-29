import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Logo } from "@/components/marketing/site-chrome";
import { getAuthUser, listMemberships } from "@/server/auth/session";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Set up your business", robots: { index: false } };
export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login?next=/onboarding");
  const memberships = await listMemberships(user);

  return (
    <div className="min-h-screen bg-gradient-to-b from-brand-50/60 to-white">
      <div className="container-page flex h-16 items-center">
        <Logo />
      </div>
      <main className="mx-auto max-w-lg px-4 pb-16 pt-8">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <p className="text-sm font-medium text-brand-700">Step 1 of 1</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight text-slate-900">Tell us about your business</h1>
          <p className="mt-1 text-sm text-slate-500">
            This creates your workspace. You can change everything later in Settings.
            {memberships.length > 0 && " You can also go back to your existing business from the dashboard."}
          </p>
          <div className="mt-6">
            <OnboardingForm />
          </div>
        </div>
      </main>
    </div>
  );
}
