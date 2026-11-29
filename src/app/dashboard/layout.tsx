import type { Metadata } from "next";
import type { ReactNode } from "react";
import { DashboardShell } from "@/components/dashboard/shell";
import { requirePageContext } from "@/server/auth/page";
import { isPlatformAdmin } from "@/server/auth/session";
import { withUserTx } from "@/server/db/client";
import { canManage } from "@/server/auth/session";

export const metadata: Metadata = { title: "Dashboard", robots: { index: false } };
export const dynamic = "force-dynamic";

function trialDaysLeft(status: string, endsAt: string | null): number | null {
  if (status !== "trial" || !endsAt) return null;
  return Math.max(0, Math.ceil((new Date(endsAt).getTime() - Date.now()) / 86_400_000));
}

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { ctx } = await requirePageContext();
  const [admin, profile] = await Promise.all([
    isPlatformAdmin(ctx.user),
    withUserTx(ctx.user, (tx) => tx<{ full_name: string }[]>`select full_name from app.profiles where user_id = ${ctx.user.userId}`),
  ]);

  if (ctx.tenant.status === "suspended" || ctx.tenant.status === "cancelled") {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6">
        <div className="max-w-md rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-sm">
          <h1 className="text-xl font-semibold text-slate-900">This business account is {ctx.tenant.status}</h1>
          <p className="mt-2 text-sm text-slate-600">Please contact support to reactivate your workspace. Your data is safe.</p>
        </div>
      </div>
    );
  }

  return (
    <DashboardShell
      user={{ email: ctx.user.email, name: profile[0]?.full_name ?? "" }}
      tenant={{
        id: ctx.tenant.id,
        name: ctx.tenant.name,
        role: ctx.role,
        planName: ctx.tenant.planName,
        status: ctx.tenant.status,
        trialEndsAt: ctx.tenant.trialEndsAt,
        trialDaysLeft: trialDaysLeft(ctx.tenant.status, ctx.tenant.trialEndsAt),
      }}
      memberships={ctx.memberships.map((m) => ({ id: m.id, name: m.name, role: m.role, planName: m.planName, status: m.status }))}
      canManage={canManage(ctx.role)}
      isPlatformAdmin={admin}
    >
      {children}
    </DashboardShell>
  );
}
