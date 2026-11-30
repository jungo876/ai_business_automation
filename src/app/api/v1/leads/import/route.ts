import { route } from "@/server/http/handler";
import { actor } from "@/server/http/api";
import { badRequest } from "@/server/http/errors";
import { readBodyLimited } from "@/server/http/request";
import { importLeadsCsv } from "@/server/services/import";

/** Upload a CSV of leads (body: the raw CSV, content-type text/csv). Owners and admins only. */
export const POST = route(
  {
    name: "leads.import",
    auth: "tenant",
    roles: ["owner", "admin"],
    rateLimit: (ctx) => [["upload_user", ctx.user.userId]],
  },
  async (ctx) => {
    const ct = (ctx.req.headers.get("content-type") ?? "").toLowerCase();
    if (!ct.startsWith("text/csv") && !ct.startsWith("text/plain")) throw badRequest("Send the file as text/csv");
    const bytes = await readBodyLimited(ctx.req, 2 * 1024 * 1024);
    return importLeadsCsv(actor(ctx), new TextDecoder("utf-8").decode(bytes));
  },
);
