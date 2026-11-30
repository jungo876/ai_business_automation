import { requirePageContext } from "@/server/auth/page";
import { listInbox } from "@/server/services/inbox";
import { listMembers } from "@/server/services/tenants";
import { PageHeader } from "@/components/ui/feedback";
import { InboxView } from "./inbox-view";

export default async function InboxPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const { ctx, actor } = await requirePageContext();
  const [items, members] = await Promise.all([listInbox(actor), listMembers(actor)]);
  return (
    <>
      <PageHeader title="Inbox" description="Every website and WhatsApp conversation in one place. Take over from the assistant at any time." />
      <InboxView
        initialItems={items}
        initialSelected={sp.c ?? items[0]?.id ?? null}
        currentUserId={ctx.user.userId}
        members={members.map((m) => ({ userId: m.userId, name: m.fullName || m.email }))}
      />
    </>
  );
}
