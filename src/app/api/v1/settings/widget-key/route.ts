import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { invalidateWidgetCache, rotateWidgetKey } from "@/server/services/tenants";

/** Rotate the public widget key (old embeds stop working immediately). */
export const POST = route(
  { name: "settings.widget_key.rotate", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const widgetKey = await rotateWidgetKey(actor(ctx));
    invalidateWidgetCache();
    return { widgetKey };
  },
);
