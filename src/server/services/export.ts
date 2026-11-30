import { withUserTx } from "../db/client";
import { audit } from "./audit";
import { assertCanManage, type Actor } from "./context";

/**
 * CSV export of leads (owners/admins). Values that a spreadsheet would treat as a
 * formula (=, +, -, @, tab, CR) are prefixed with a quote to prevent CSV/formula
 * injection when the file is opened in Excel or Google Sheets.
 */
export function csvCell(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = Array.isArray(v) ? v.join("; ") : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
}

const MAX_ROWS = 50_000;

export async function exportLeadsCsv(actor: Actor): Promise<{ csv: string; count: number }> {
  assertCanManage(actor);
  return withUserTx(actor.user, async (tx) => {
    const rows = await tx<
      {
        name: string; email: string | null; phone: string | null; company: string | null; source: string; status: string;
        deal_value: string | null; tags: string[]; assignee: string | null; message: string | null; consent_marketing: boolean;
        created_at: Date; last_activity_at: Date;
      }[]
    >`
      select l.name, l.email, l.phone, l.company, l.source, l.status, l.deal_value::text, l.tags,
             p.full_name as assignee, l.message, l.consent_marketing, l.created_at, l.last_activity_at
      from app.leads l left join app.profiles p on p.user_id = l.assigned_to
      where l.tenant_id = ${actor.tenantId} and l.deleted_at is null
      order by l.created_at desc
      limit ${MAX_ROWS}`;
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "lead.export",
      ipHash: actor.ipHash,
      metadata: { rows: rows.length },
    });
    const csv = toCsv(
      ["Name", "Email", "Phone", "Company", "Source", "Status", "Deal value (INR)", "Tags", "Assigned to", "Message", "Marketing consent", "Created at", "Last activity"],
      rows.map((r) => [r.name, r.email, r.phone, r.company, r.source, r.status, r.deal_value, r.tags, r.assignee, r.message, r.consent_marketing ? "yes" : "no", r.created_at, r.last_activity_at]),
    );
    return { csv, count: rows.length };
  });
}
