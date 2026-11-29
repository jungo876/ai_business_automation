import { route } from "@/server/http/handler";
import { readJson, uuidParam } from "@/server/http/request";
import { actor, noContent } from "@/server/http/api";
import { deleteCustomer, getCustomer, updateCustomer } from "@/server/services/customers";
import { customerUpdateSchema } from "@/lib/validation";

type P = { id: string };

export const GET = route<P, "tenant">(
  { name: "customers.get", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => getCustomer(actor(ctx), uuidParam(ctx.params.id)),
);

export const PATCH = route<P, "tenant">(
  { name: "customers.update", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => updateCustomer(actor(ctx), uuidParam(ctx.params.id), await readJson(ctx.req, customerUpdateSchema)),
);

export const DELETE = route<P, "tenant">(
  { name: "customers.delete", auth: "tenant", roles: ["owner", "admin"], rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => {
    await deleteCustomer(actor(ctx), uuidParam(ctx.params.id));
    return noContent();
  },
);
