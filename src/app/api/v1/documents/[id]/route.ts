import { route } from "@/server/http/handler";
import { uuidParam } from "@/server/http/request";
import { actor, noContent } from "@/server/http/api";
import { deleteDocument } from "@/server/services/documents";

export const DELETE = route<{ id: string }, "tenant">(
  { name: "documents.delete", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await deleteDocument(actor(ctx), uuidParam(ctx.params.id));
    return noContent();
  },
);
