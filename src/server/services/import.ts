import { withUserTx } from "../db/client";
import { badRequest, quotaExceeded } from "../http/errors";
import { audit } from "./audit";
import { assertCanManage, type Actor } from "./context";
import { leadCreateSchema } from "@/lib/validation";
import { LEAD_SOURCES, LEAD_STATUSES } from "@/lib/types";

/**
 * CSV lead import (owners/admins). RFC 4180 parsing (quoted fields, escaped quotes,
 * CRLF, newlines inside quotes), header auto-mapping, per-row validation with the same
 * schema as the API, duplicate skipping (email/phone already in the business or earlier
 * in the file) and plan quota enforcement. Imports never trigger follow-up workflows,
 * so importing an old list cannot spam past contacts.
 */
export const MAX_IMPORT_ROWS = 5000;

export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"') {
        if (s[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"' && field === "") {
      inQuotes = true;
    } else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      field = "";
      if (row.some((f) => f.trim() !== "")) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim() !== "")) rows.push(row);
  return rows;
}

const HEADER_ALIASES: Record<string, string[]> = {
  name: ["name", "full name", "fullname", "customer name", "contact name", "lead name", "naam"],
  email: ["email", "e-mail", "email address", "mail"],
  phone: ["phone", "mobile", "mobile number", "phone number", "contact number", "whatsapp", "contact"],
  company: ["company", "business", "organisation", "organization", "firm"],
  message: ["message", "notes", "note", "requirement", "comments", "remarks", "enquiry", "inquiry"],
  status: ["status", "stage"],
  source: ["source", "lead source"],
  dealValue: ["deal value", "value", "amount", "budget", "deal"],
  tags: ["tags", "tag", "labels"],
};

export function mapHeaders(header: string[]): Record<string, number> {
  const map: Record<string, number> = {};
  header.forEach((h, i) => {
    const key = h.trim().toLowerCase().replace(/[_\s]+/g, " ").replace(/\(.*\)/, "").trim();
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (map[field] === undefined && aliases.includes(key)) map[field] = i;
    }
  });
  return map;
}

export interface ImportResult {
  imported: number;
  skippedDuplicates: number;
  errors: Array<{ row: number; message: string }>;
  totalRows: number;
}

export async function importLeadsCsv(actor: Actor, csvText: string): Promise<ImportResult> {
  assertCanManage(actor);
  const rows = parseCsv(csvText);
  if (rows.length < 2) throw badRequest("The file needs a header row and at least one lead");
  const header = rows[0];
  const cols = mapHeaders(header);
  if (cols.name === undefined) throw badRequest("Couldn't find a 'Name' column");
  if (cols.email === undefined && cols.phone === undefined) throw badRequest("Couldn't find an 'Email' or 'Phone' column");
  const data = rows.slice(1);
  if (data.length > MAX_IMPORT_ROWS) throw badRequest(`At most ${MAX_IMPORT_ROWS} rows per import`);

  const get = (r: string[], f: string) => (cols[f] !== undefined ? (r[cols[f]] ?? "").trim() : "");
  const errors: ImportResult["errors"] = [];
  const valid: Array<{ row: number; lead: ReturnType<typeof leadCreateSchema.parse> }> = [];
  data.forEach((r, i) => {
    const status = get(r, "status").toLowerCase();
    const source = get(r, "source").toLowerCase().replace(/\s+/g, "_");
    const deal = get(r, "dealValue").replace(/[₹,\s]/g, "").replace(/^rs\.?/i, "");
    const parsed = leadCreateSchema.safeParse({
      name: get(r, "name"),
      email: get(r, "email"),
      phone: get(r, "phone"),
      company: get(r, "company"),
      message: get(r, "message"),
      status: (LEAD_STATUSES as readonly string[]).includes(status) ? status : "new",
      source: (LEAD_SOURCES as readonly string[]).includes(source) ? source : "import",
      dealValue: deal && !Number.isNaN(Number(deal)) ? Number(deal) : null,
      tags: get(r, "tags")
        .split(/[;|]/)
        .map((t) => t.trim())
        .filter(Boolean),
    });
    if (parsed.success) valid.push({ row: i + 2, lead: parsed.data });
    else errors.push({ row: i + 2, message: parsed.error.issues.map((x) => `${x.path.join(".") || "row"}: ${x.message}`).join("; ") });
  });

  return withUserTx(actor.user, async (tx) => {
    const existing = await tx<{ email: string | null; phone: string | null }[]>`
      select lower(email) as email, phone from app.leads where tenant_id = ${actor.tenantId} and deleted_at is null`;
    const seenEmail = new Set(existing.map((e) => e.email).filter(Boolean) as string[]);
    const seenPhone = new Set(existing.map((e) => e.phone).filter(Boolean) as string[]);
    let skipped = 0;
    const toInsert: typeof valid = [];
    for (const v of valid) {
      const e = v.lead.email?.toLowerCase() ?? null;
      const p = v.lead.phone ?? null;
      if ((e && seenEmail.has(e)) || (p && seenPhone.has(p))) {
        skipped++;
        continue;
      }
      if (e) seenEmail.add(e);
      if (p) seenPhone.add(p);
      toInsert.push(v);
    }
    if (toInsert.length) {
      const [q] = await tx<{ v: string }[]>`
        select app.consume_quota(${actor.tenantId}, 'leads', ${toInsert.length}, ${actor.limits.leads_per_month ?? null})::text as v`;
      if (Number(q.v) < 0) {
        throw quotaExceeded(`Importing ${toInsert.length} leads would exceed your plan's monthly lead limit. Import fewer rows or upgrade.`);
      }
      const records = toInsert.map(({ lead }) => ({
        tenant_id: actor.tenantId,
        name: lead.name,
        email: lead.email,
        phone: lead.phone,
        company: lead.company,
        message: lead.message,
        source: lead.source,
        status: lead.status,
        deal_value: lead.dealValue ?? null,
        tags: lead.tags,
      }));
      for (let i = 0; i < records.length; i += 500) {
        const batch = records.slice(i, i + 500);
        const ids = await tx<{ id: string }[]>`
          insert into app.leads ${tx(batch, "tenant_id", "name", "email", "phone", "company", "message", "source", "status", "deal_value", "tags")}
          returning id`;
        const acts = ids.map((r) => ({ tenant_id: actor.tenantId, lead_id: r.id, actor_user_id: actor.user.userId, type: "imported", body: "Imported from CSV" }));
        await tx`insert into app.activities ${tx(acts, "tenant_id", "lead_id", "actor_user_id", "type", "body")}`;
      }
    }
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "lead.import",
      ipHash: actor.ipHash,
      metadata: { imported: toInsert.length, skipped, errors: errors.length },
    });
    return { imported: toInsert.length, skippedDuplicates: skipped, errors: errors.slice(0, 100), totalRows: data.length };
  });
}
