import { requirePageContext } from "@/server/auth/page";
import { listDocuments } from "@/server/services/documents";
import { canManage } from "@/server/auth/session";
import { embeddingModelId } from "@/server/ai/registry";
import { env } from "@/server/config/env";
import { PageHeader } from "@/components/ui/feedback";
import { KnowledgeView } from "./knowledge-view";

export default async function KnowledgePage() {
  const { ctx, actor } = await requirePageContext();
  const docs = await listDocuments(actor);
  return (
    <>
      <PageHeader
        title="Knowledge base"
        description="Documents your AI assistant uses to answer questions. Answers cite these sources."
      />
      <KnowledgeView
        initial={docs}
        canManage={canManage(ctx.role)}
        maxBytes={env().UPLOAD_MAX_BYTES}
        embeddingsConfigured={embeddingModelId() !== null}
        limits={{ documents: ctx.tenant.limits.documents ?? null, storageMb: ctx.tenant.limits.storage_mb ?? null }}
      />
    </>
  );
}
