import { route } from "@/server/http/handler";
import { afterWrite } from "@/server/http/api";
import { retryJob } from "@/server/services/admin";

export const POST = route<{ id: string }, "platform_admin">(
  { name: "admin.jobs.retry", auth: "platform_admin", rateLimit: (ctx) => [["admin_user", ctx.user.userId]] },
  async (ctx) => {
    await retryJob(ctx.user, ctx.params.id);
    afterWrite();
    return { ok: true };
  },
);
