import { route } from "@/server/http/handler";
import { uuidParam } from "@/server/http/request";
import { actor, afterWrite } from "@/server/http/api";
import { reprocessDocument } from "@/server/services/documents";

export const POST = route<{ id: string }, "tenant">(
  { name: "documents.reprocess", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["upload_user", ctx.user.userId]] },
  async (ctx) => {
    await reprocessDocument(actor(ctx), uuidParam(ctx.params.id));
    afterWrite();
    return { ok: true };
  },
);
