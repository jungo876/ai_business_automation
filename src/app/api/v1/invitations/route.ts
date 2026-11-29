import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { actor, afterWrite, created } from "@/server/http/api";
import { inviteMember, listInvitations } from "@/server/services/tenants";
import { inviteSchema } from "@/lib/validation";

export const GET = route(
  { name: "invitations.list", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const rows = await listInvitations(actor(ctx));
    return {
      items: rows.map((r) => ({ id: r.id, email: r.email, role: r.role, expiresAt: r.expires_at.toISOString(), createdAt: r.created_at.toISOString() })),
    };
  },
);

export const POST = route(
  {
    name: "invitations.create",
    auth: "tenant",
    roles: ["owner", "admin"],
    rateLimit: (ctx) => [
      ["invite_user", ctx.user.userId],
      ["api_user", ctx.user.userId],
    ],
  },
  async (ctx) => {
    const result = await inviteMember(actor(ctx), await readJson(ctx.req, inviteSchema));
    afterWrite();
    return created(result);
  },
);
