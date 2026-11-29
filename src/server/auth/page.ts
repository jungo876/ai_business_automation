import "server-only";
import { redirect } from "next/navigation";
import { getAuthUser, isPlatformAdmin, resolveTenantContext, type TenantContext } from "./session";
import { actorFrom, type Actor } from "../services/context";
import type { TenantRole } from "@/lib/types";

/**
 * For server-rendered dashboard pages: resolve the session and active tenant, or
 * redirect (login / onboarding). Returns an Actor for calling services directly.
 */
export async function requirePageContext(roles?: TenantRole[]): Promise<{ ctx: TenantContext; actor: Actor }> {
  const user = await getAuthUser();
  if (!user) redirect("/login");
  const ctx = await resolveTenantContext();
  if (!ctx) redirect("/onboarding");
  if (roles && !roles.includes(ctx.role)) redirect("/dashboard?denied=1");
  return { ctx, actor: actorFrom(ctx) };
}

export async function requirePlatformAdminPage() {
  const user = await getAuthUser();
  if (!user) redirect("/login?next=/admin");
  if (!(await isPlatformAdmin(user))) redirect("/dashboard?denied=1");
  return user;
}
