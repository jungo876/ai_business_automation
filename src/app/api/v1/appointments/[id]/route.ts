import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, noContent } from "@/server/http/api";
import { deleteAppointment, updateAppointment } from "@/server/services/appointments";
import { appointmentUpdateSchema } from "@/lib/validation";

type P = { id: string };

export const PATCH = route<P, "tenant">(
  { name: "appointments.update", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => updateAppointment(actor(ctx), uuidParam(ctx.params.id), await readJson(ctx.req, appointmentUpdateSchema)),
);

export const DELETE = route<P, "tenant">(
  { name: "appointments.delete", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await deleteAppointment(actor(ctx), uuidParam(ctx.params.id));
    return noContent();
  },
);
