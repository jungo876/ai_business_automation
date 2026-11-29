import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, afterWrite, noContent } from "@/server/http/api";
import { deleteLead, getLead, updateLead } from "@/server/services/leads";
import { leadUpdateSchema } from "@/lib/validation";

type P = { id: string };

export const GET = route<P, "tenant">(
  { name: "leads.get", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => getLead(actor(ctx), uuidParam(ctx.params.id)),
);

export const PATCH = route<P, "tenant">(
  { name: "leads.update", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const lead = await updateLead(actor(ctx), uuidParam(ctx.params.id), await readJson(ctx.req, leadUpdateSchema));
    afterWrite();
    return lead;
  },
);

export const DELETE = route<P, "tenant">(
  { name: "leads.delete", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await deleteLead(actor(ctx), uuidParam(ctx.params.id));
    return noContent();
  },
);
