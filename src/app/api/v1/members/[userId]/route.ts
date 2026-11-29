import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, noContent } from "@/server/http/api";
import { removeMember, updateMemberRole } from "@/server/services/tenants";
import { memberRoleSchema } from "@/lib/validation";

type P = { userId: string };

export const PATCH = route<P, "tenant">(
  { name: "members.update_role", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const { role } = await readJson(ctx.req, memberRoleSchema);
    await updateMemberRole(actor(ctx), uuidParam(ctx.params.userId), role);
    return { ok: true };
  },
);

export const DELETE = route<P, "tenant">(
  { name: "members.remove", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await removeMember(actor(ctx), uuidParam(ctx.params.userId));
    return noContent();
  },
);
