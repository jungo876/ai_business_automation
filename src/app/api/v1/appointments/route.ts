import { z } from "zod";
import { route } from "@/server/http/handler";
import { readJson, readQuery } from "@/server/http/request";
import { actor, afterWrite, created } from "@/server/http/api";
import { createAppointment, listAppointments } from "@/server/services/appointments";
import { appointmentSchema } from "@/lib/validation";

const query = z.object({ from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional() });

export const GET = route(
  { name: "appointments.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const q = readQuery(ctx.req, query);
    const from = q.from ? new Date(q.from) : new Date(Date.now() - 24 * 3600_000);
    const to = q.to ? new Date(q.to) : new Date(from.getTime() + 60 * 24 * 3600_000);
    return { items: await listAppointments(actor(ctx), { from, to }) };
  },
);

export const POST = route(
  { name: "appointments.create", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    const a = await createAppointment(actor(ctx), await readJson(ctx.req, appointmentSchema));
    afterWrite();
    return created(a);
  },
);
