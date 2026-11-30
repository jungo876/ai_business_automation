import { z } from "zod";
import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, noContent } from "@/server/http/api";
import { disconnectWhatsApp, updateWhatsApp } from "@/server/services/channels";

type P = { id: string };

export const PATCH = route<P, "tenant">(
  { name: "channels.whatsapp.update", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const body = await readJson(ctx.req, z.object({ botEnabled: z.boolean().optional(), isActive: z.boolean().optional() }));
    await updateWhatsApp(actor(ctx), uuidParam(ctx.params.id), body);
    return { ok: true };
  },
);

export const DELETE = route<P, "tenant">(
  { name: "channels.whatsapp.disconnect", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await disconnectWhatsApp(actor(ctx), uuidParam(ctx.params.id));
    return noContent();
  },
);
