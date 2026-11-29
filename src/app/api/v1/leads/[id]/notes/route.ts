import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, created } from "@/server/http/api";
import { addNote } from "@/server/services/leads";
import { noteSchema } from "@/lib/validation";

export const POST = route<{ id: string }, "tenant">(
  { name: "leads.note", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => created({ activities: await addNote(actor(ctx), uuidParam(ctx.params.id), await readJson(ctx.req, noteSchema)) }),
);
