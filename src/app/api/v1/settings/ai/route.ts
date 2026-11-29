import { route } from "@/server/http/handler";
import { readJson } from "@/server/http/request";
import { actor } from "@/server/http/api";
import { aiUsageSummary, getAiSettings, updateAiSettings } from "@/server/services/ai-settings";
import { aiStatus } from "@/server/ai/registry";
import { aiSettingsSchema } from "@/lib/validation";

export const GET = route(
  { name: "settings.ai.get", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const [settings, usage] = await Promise.all([getAiSettings(actor(ctx)), aiUsageSummary(actor(ctx))]);
    // Only non-secret provider info (name/model/circuit state) is returned.
    return { settings, usage, providers: aiStatus() };
  },
);

export const PATCH = route(
  { name: "settings.ai.update", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => updateAiSettings(actor(ctx), await readJson(ctx.req, aiSettingsSchema)),
);
