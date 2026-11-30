import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { actor, created } from "@/server/http/api";
import { connectWhatsApp, listWhatsAppAccounts } from "@/server/services/channels";
import { channelAccountSchema } from "@/lib/validation";

export const GET = route(
  { name: "channels.whatsapp.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => ({ items: await listWhatsAppAccounts(actor(ctx)) }),
);

export const POST = route(
  { name: "channels.whatsapp.connect", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await connectWhatsApp(actor(ctx), await readJson(ctx.req, channelAccountSchema));
    return created({ ok: true });
  },
);
