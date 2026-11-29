import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { actor, created } from "@/server/http/api";
import { createWorkflow, listWorkflows } from "@/server/automation/workflows";
import { workflowSchema } from "@/lib/validation";

export const GET = route(
  { name: "workflows.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => ({ items: await listWorkflows(actor(ctx)) }),
);

export const POST = route(
  { name: "workflows.create", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => created(await createWorkflow(actor(ctx), await readJson(ctx.req, workflowSchema))),
);
