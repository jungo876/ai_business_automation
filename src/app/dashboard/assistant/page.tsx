import { requirePageContext } from "@/server/auth/page";
import { listConversations, loadAiSettings } from "@/server/ai/chat";
import { withUserTx } from "@/server/db/client";
import { aiStatus } from "@/server/ai/registry";
import { PageHeader } from "@/components/ui/feedback";
import { AssistantView } from "./assistant-view";

export default async function AssistantPage() {
  const { ctx } = await requirePageContext();
  const [conversations, settings, docCount] = await Promise.all([
    listConversations(ctx.user, ctx.tenant.id, 50),
    withUserTx(ctx.user, (tx) => loadAiSettings(tx, ctx.tenant.id)),
    withUserTx(ctx.user, (tx) => tx<{ n: number }[]>`
      select count(*)::int as n from app.documents where tenant_id = ${ctx.tenant.id} and status = 'ready' and deleted_at is null`),
  ]);
  const status = aiStatus();
  return (
    <>
      <PageHeader
        title="AI assistant"
        description="Test your assistant with real customer questions and review every conversation from your website."
      />
      <AssistantView
        assistantName={settings.assistant_name}
        readyDocuments={docCount[0]?.n ?? 0}
        llmConfigured={status.chat.length > 0}
        conversations={conversations.map((c) => ({
          id: c.id,
          channel: c.channel,
          title: c.title,
          messageCount: c.message_count,
          leadId: c.lead_id,
          lastMessageAt: c.last_message_at.toISOString(),
        }))}
      />
    </>
  );
}
