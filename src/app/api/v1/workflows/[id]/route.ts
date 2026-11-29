import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, noContent } from "@/server/http/api";
import { deleteWorkflow, updateWorkflow } from "@/server/automation/workflows";
import { workflowSchema } from "@/lib/validation";

type P = { id: string };

export const PUT = route<P, "tenant">(
  { name: "workflows.update", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => updateWorkflow(actor(ctx), uuidParam(ctx.params.id), await readJson(ctx.req, workflowSchema)),
);

export const DELETE = route<P, "tenant">(
  { name: "workflows.delete", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await deleteWorkflow(actor(ctx), uuidParam(ctx.params.id));
    return noContent();
  },
);
