import { notFound } from "next/navigation";
import { requirePageContext } from "@/server/auth/page";
import { getLead } from "@/server/services/leads";
import { listMembers } from "@/server/services/tenants";
import { AppError } from "@/server/http/errors";
import { canManage } from "@/server/auth/session";
import { LeadDetail } from "./lead-detail";

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { ctx, actor } = await requirePageContext();
  const data = await Promise.all([getLead(actor, id), listMembers(actor)]).catch((err: unknown) => {
    if (err instanceof AppError && err.status === 404) return null;
    throw err;
  });
  if (!data) notFound();
  const [{ lead, activities }, members] = data;
  return (
    <LeadDetail
      lead={lead}
      activities={activities}
      members={members.map((m) => ({ userId: m.userId, name: m.fullName || m.email }))}
      canDelete={canManage(ctx.role)}
    />
  );
}
