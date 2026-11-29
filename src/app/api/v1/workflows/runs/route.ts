import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { listRuns } from "@/server/automation/workflows";

export const GET = route(
  { name: "workflows.runs", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const rows = await listRuns(actor(ctx));
    return {
      items: rows.map((r) => ({
        id: r.id,
        workflowName: r.workflow_name,
        leadId: r.lead_id,
        leadName: r.lead_name,
        status: r.status,
        currentStep: r.current_step,
        stepCount: r.step_count,
        error: r.error,
        createdAt: r.created_at.toISOString(),
        updatedAt: r.updated_at.toISOString(),
      })),
    };
  },
);
