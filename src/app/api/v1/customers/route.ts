import { z } from "zod";
import { route } from "@/server/http/handler";
import { readJson, readQuery } from "@/server/http/request";
import { actor, created } from "@/server/http/api";
import { createCustomer, listCustomers } from "@/server/services/customers";
import { customerSchema } from "@/lib/validation";

const query = z.object({
  q: z.string().max(100).optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const GET = route(
  { name: "customers.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => listCustomers(actor(ctx), readQuery(ctx.req, query)),
);

export const POST = route(
  { name: "customers.create", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => created(await createCustomer(actor(ctx), await readJson(ctx.req, customerSchema))),
);
