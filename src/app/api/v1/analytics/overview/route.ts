import { z } from "zod";
import { route } from "@/server/http/handler";
import { readQuery } from "@/server/http/request";
import { actor } from "@/server/http/api";
import { overview } from "@/server/services/analytics";

export const GET = route(
  { name: "analytics.overview", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const { days } = readQuery(ctx.req, z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }));
    return overview(actor(ctx), days);
  },
);
