import { route } from "@/server/http/handler";
import { uuidParam } from "@/server/http/request";
import { actor, noContent } from "@/server/http/api";
import { revokeInvitation } from "@/server/services/tenants";

export const DELETE = route<{ id: string }, "tenant">(
  { name: "invitations.revoke", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await revokeInvitation(actor(ctx), uuidParam(ctx.params.id));
    return noContent();
  },
);
