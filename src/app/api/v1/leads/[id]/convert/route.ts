import { route } from "@/server/http/handler";
import { uuidParam } from "@/server/http/request";
import { actor, afterWrite } from "@/server/http/api";
import { convertLeadToCustomer } from "@/server/services/leads";

export const POST = route<{ id: string }, "tenant">(
  { name: "leads.convert", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const result = await convertLeadToCustomer(actor(ctx), uuidParam(ctx.params.id));
    afterWrite();
    return result;
  },
);
