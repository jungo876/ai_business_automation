/**
 * Minimal, safe templating for workflow messages: `{{lead.name}}` style placeholders
 * from a fixed allow-list. No logic, no code execution, unknown placeholders render
 * as empty strings. HTML output is escaped.
 */
export interface TemplateVars {
  lead: { name: string; email?: string | null; phone?: string | null; company?: string | null; status?: string };
  business: { name: string; phone?: string | null; email?: string | null; website?: string | null };
  link?: string;
}

const PLACEHOLDER = /\{\{\s*([A-Za-z_]+)\.([A-Za-z_]+)\s*\}\}|\{\{\s*(link)\s*\}\}/g;

export function render(template: string, vars: TemplateVars): string {
  return template.replace(PLACEHOLDER, (_m, scope: string | undefined, key: string | undefined, link: string | undefined) => {
    if (link) return vars.link ?? "";
    const obj = scope === "lead" ? vars.lead : scope === "business" ? vars.business : undefined;
    // Own properties only: blocks __proto__/constructor lookups.
    const v = obj && key && Object.hasOwn(obj, key) ? (obj as Record<string, unknown>)[key] : undefined;
    return typeof v === "string" ? v : "";
  });
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Plain text -> simple, safe HTML email body. */
export function textToHtml(text: string, footer?: string): string {
  const body = escapeHtml(text)
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${p.replace(/\n/g, "<br>")}</p>`)
    .join("");
  const foot = footer ? `<p style="margin-top:24px;color:#6b7280;font-size:12px">${escapeHtml(footer)}</p>` : "";
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#111827;max-width:560px;margin:0 auto;padding:24px">${body}${foot}</body></html>`;
}
