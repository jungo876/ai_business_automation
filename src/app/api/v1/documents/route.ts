import { route } from "@/server/http/handler";
import { actor, afterWrite, created } from "@/server/http/api";
import { AppError, badRequest, payloadTooLarge } from "@/server/http/errors";
import { env } from "@/server/config/env";
import { listDocuments, uploadDocument } from "@/server/services/documents";

export const GET = route(
  { name: "documents.list", auth: "tenant", rateLimit: (ctx) => [["api_user", ctx.user.userId]] },
  async (ctx) => ({ items: await listDocuments(actor(ctx)) }),
);

/** multipart/form-data upload: field `file` (+ optional `title`). Admins/owners only. */
export const POST = route(
  {
    name: "documents.upload",
    auth: "tenant",
    roles: ["owner", "admin"],
    rateLimit: (ctx) => [
      ["upload_user", ctx.user.userId],
      ["api_user", ctx.user.userId],
    ],
  },
  async (ctx) => {
    const max = env().UPLOAD_MAX_BYTES;
    // formData() buffers the whole body, so require a declared length (no chunked uploads).
    const declaredHeader = ctx.req.headers.get("content-length");
    if (!declaredHeader) throw new AppError(411, "length_required", "Content-Length header is required for uploads");
    const declared = Number(declaredHeader);
    if (declared > max + 64 * 1024) throw payloadTooLarge(`File is larger than ${Math.round(max / 1024 / 1024)} MB`);
    const ct = ctx.req.headers.get("content-type") ?? "";
    if (!ct.includes("multipart/form-data")) throw badRequest("Use multipart/form-data with a 'file' field");

    const form = await ctx.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) throw badRequest("Missing 'file' field");
    if (file.size > max) throw payloadTooLarge(`File is larger than ${Math.round(max / 1024 / 1024)} MB`);
    const title = typeof form.get("title") === "string" ? String(form.get("title")).slice(0, 200) : undefined;

    const doc = await uploadDocument(actor(ctx), { name: file.name, data: Buffer.from(await file.arrayBuffer()) }, title);
    afterWrite();
    return created(doc);
  },
);
