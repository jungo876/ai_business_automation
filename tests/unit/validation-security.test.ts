import { describe, expect, it } from "vitest";
import {
  enquirySchema,
  leadCreateSchema,
  normalizePhone,
  passwordSchema,
  publicLeadSchema,
  registerSchema,
  slugify,
  tenantSettingsSchema,
  workflowSchema,
} from "@/lib/validation";
import { FileRejectedError, sanitizeFilename, validateFile } from "@/server/ai/files";
import { escapeHtml, render, textToHtml } from "@/server/notifications/templates";
import { verifyMetaSignature } from "@/server/notifications/whatsapp";
import { matchesConditions } from "@/server/automation/workflows";
import { parseEnv } from "@/server/config/env";
import { createHmac } from "node:crypto";

describe("form validation", () => {
  it("normalises Indian mobile numbers to E.164", () => {
    expect(normalizePhone("98765 43210")).toBe("+919876543210");
    expect(normalizePhone("+91-98765-43210")).toBe("+919876543210");
    expect(normalizePhone("09876543210")).toBe("+919876543210");
    expect(normalizePhone("+14155552671")).toBe("+14155552671");
    expect(normalizePhone("12345")).toBeNull();
    expect(normalizePhone("5876543210")).toBeNull(); // Indian mobiles start 6-9
  });

  it("requires an email or phone on leads and cleans input", () => {
    expect(leadCreateSchema.safeParse({ name: "Ravi" }).success).toBe(false);
    const ok = leadCreateSchema.parse({ name: "  Ravi\u0007 ", phone: "9876543210", tags: ["VIP", "vip", "Follow-up"] });
    expect(ok.name).toBe("Ravi");
    expect(ok.phone).toBe("+919876543210");
    expect(ok.tags).toEqual(["vip", "follow-up"]);
    expect(ok.source).toBe("manual");
  });

  it("rejects invalid emails, oversize fields and bad enums", () => {
    expect(leadCreateSchema.safeParse({ name: "A", email: "not-an-email" }).success).toBe(false);
    expect(leadCreateSchema.safeParse({ name: "x".repeat(121), email: "a@b.in" }).success).toBe(false);
    expect(leadCreateSchema.safeParse({ name: "A", email: "a@b.in", status: "hacked" }).success).toBe(false);
    expect(leadCreateSchema.safeParse({ name: "A", email: "a@b.in", dealValue: -5 }).success).toBe(false);
  });

  it("enforces password strength", () => {
    expect(passwordSchema.safeParse("short").success).toBe(false);
    expect(passwordSchema.safeParse("alllowercase123").success).toBe(false);
    expect(passwordSchema.safeParse("NoDigitsHereAtAll").success).toBe(false);
    expect(passwordSchema.safeParse("Str0ngPassword").success).toBe(true);
    expect(registerSchema.safeParse({ fullName: "A", email: "a@b.in", password: "Str0ngPassword" }).success).toBe(false);
  });

  it("public lead schema accepts honeypot field but enquiries require a message", () => {
    expect(publicLeadSchema.safeParse({ name: "A", email: "a@b.in", website: "spam" }).success).toBe(true);
    expect(enquirySchema.safeParse({ name: "A", email: "a@b.in", message: "hi" }).success).toBe(false);
  });

  it("normalises allowed origins and rejects non-URLs", () => {
    const ok = tenantSettingsSchema.parse({ allowedOrigins: ["https://www.example.in/contact?x=1"] });
    expect(ok.allowedOrigins).toEqual(["https://www.example.in"]);
    expect(tenantSettingsSchema.safeParse({ allowedOrigins: ["javascript:alert(1)"] }).success).toBe(false);
  });

  it("slugifies business names", () => {
    expect(slugify("Sunrise Dental Clinic!!")).toBe("sunrise-dental-clinic");
    expect(slugify("  ---  ")).toBe("");
  });

  it("validates workflow definitions strictly", () => {
    const base = { name: "W", trigger: "lead.created", steps: [{ type: "wait", minutes: 10 }] };
    expect(workflowSchema.safeParse(base).success).toBe(true);
    expect(workflowSchema.safeParse({ ...base, steps: [] }).success).toBe(false);
    expect(workflowSchema.safeParse({ ...base, steps: [{ type: "exec", cmd: "rm -rf /" }] }).success).toBe(false);
    expect(workflowSchema.safeParse({ ...base, steps: [{ type: "wait", minutes: 0 }] }).success).toBe(false);
    expect(
      workflowSchema.safeParse({ ...base, steps: [{ type: "send_whatsapp", templateName: "Bad Name!", params: [] }] }).success,
    ).toBe(false);
  });
});

describe("workflow condition matching", () => {
  const wf = (conditions: object, trigger = "lead.created") => ({ trigger, conditions });
  it("matches trigger, sources and target status", () => {
    expect(matchesConditions(wf({}), { source: "chatbot", status: "new" }, { event: "lead.created" })).toBe(true);
    expect(matchesConditions(wf({ sources: ["website_form"] }), { source: "chatbot", status: "new" }, { event: "lead.created" })).toBe(false);
    expect(matchesConditions(wf({}, "lead.status_changed"), { source: "manual", status: "won" }, { event: "lead.created" })).toBe(false);
    expect(matchesConditions(wf({ toStatus: "won" }, "lead.status_changed"), { source: "manual", status: "won" }, { event: "lead.status_changed", toStatus: "won" })).toBe(true);
    expect(matchesConditions(wf({ toStatus: "won" }, "lead.status_changed"), { source: "manual", status: "lost" }, { event: "lead.status_changed", toStatus: "lost" })).toBe(false);
  });
});

/** Minimal ZIP containing only local file headers with the given names (enough for our scanner). */
function fakeZip(names: string[]): Buffer {
  const parts: Buffer[] = [];
  for (const n of names) {
    const name = Buffer.from(n);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(name.length, 26);
    parts.push(h, name);
  }
  return Buffer.concat(parts);
}

describe("upload validation (malicious files)", () => {
  it("rejects disallowed extensions and spoofed types", () => {
    expect(() => validateFile("invoice.exe", Buffer.from("MZ..."))).toThrow(FileRejectedError);
    expect(() => validateFile("doc.pdf", Buffer.from("not a pdf at all"))).toThrow(/not a valid PDF/);
    expect(() => validateFile("notes.txt", Buffer.from([0, 1, 2, 3, 0, 0]))).toThrow(/UTF-8/);
    expect(() => validateFile("empty.txt", Buffer.alloc(0))).toThrow(/empty/);
  });

  it("rejects PDFs with active content", () => {
    const pdf = Buffer.from("%PDF-1.7\n1 0 obj << /OpenAction << /S /JavaScript /JS (app.alert(1)) >> >>");
    expect(() => validateFile("x.pdf", pdf)).toThrow(/active content/);
    expect(validateFile("ok.pdf", Buffer.from("%PDF-1.4\n%%EOF")).kind).toBe("pdf");
  });

  it("rejects macro-enabled or fake DOCX files", () => {
    expect(() => validateFile("m.docx", fakeZip(["word/document.xml", "word/vbaProject.bin"]))).toThrow(/macros/);
    expect(() => validateFile("f.docx", fakeZip(["random.txt"]))).toThrow(/not a valid DOCX/);
    expect(validateFile("ok.docx", fakeZip(["[Content_Types].xml", "word/document.xml"])).kind).toBe("docx");
  });

  it("enforces the size limit", () => {
    expect(() => validateFile("big.txt", Buffer.alloc(11 * 1024 * 1024, 97))).toThrow(/larger than/);
  });

  it("sanitises filenames (no path traversal or control chars)", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\evil\\..\\x.pdf")).toBe("x.pdf");
    expect(sanitizeFilename("re<script>port.pdf")).toBe("re_script_port.pdf");
    expect(sanitizeFilename("...hidden.txt")).toBe("hidden.txt");
  });
});

describe("message templating", () => {
  const vars = { lead: { name: "Priya", email: null }, business: { name: "Acme <Clinic>" }, link: "https://x/y" };
  it("renders allow-listed placeholders only", () => {
    expect(render("Hi {{lead.name}} from {{ business.name }} {{link}}", vars)).toBe("Hi Priya from Acme <Clinic> https://x/y");
    expect(render("{{lead.email}}{{lead.__proto__}}{{process.env}}", vars)).toBe("");
  });
  it("escapes HTML in email bodies", () => {
    expect(escapeHtml(`<img src=x onerror="a">`)).toBe("&lt;img src=x onerror=&quot;a&quot;&gt;");
    expect(textToHtml("Hi <b>x</b>\n\nBye")).not.toContain("<b>");
  });
});

describe("WhatsApp webhook signature", () => {
  it("verifies HMAC-SHA256 with constant-time compare", () => {
    const body = JSON.stringify({ entry: [] });
    const sig = "sha256=" + createHmac("sha256", "secret").update(body).digest("hex");
    expect(verifyMetaSignature(body, sig, "secret")).toBe(true);
    expect(verifyMetaSignature(body, sig, "other")).toBe(false);
    expect(verifyMetaSignature(body + " ", sig, "secret")).toBe(false);
    expect(verifyMetaSignature(body, null, "secret")).toBe(false);
    expect(verifyMetaSignature(body, "sha256=abc", "secret")).toBe(false);
  });
});

describe("environment validation", () => {
  const base = {
    DATABASE_URL: "postgres://x",
    NEXT_PUBLIC_SUPABASE_URL: "http://localhost:54321",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "x".repeat(30),
    SUPABASE_SERVICE_ROLE_KEY: "y".repeat(30),
  };
  it("accepts a minimal development config", () => {
    expect(() => parseEnv(base)).not.toThrow();
  });
  it("refuses insecure production configs", () => {
    expect(() => parseEnv({ ...base, APP_ENV: "production" })).toThrow(/REDIS_URL/);
    const prod = { ...base, APP_ENV: "production", REDIS_URL: "redis://r", IP_HASH_SALT: "s".repeat(32), CRON_SECRET: "c".repeat(32) };
    expect(() => parseEnv(prod)).not.toThrow();
    expect(() => parseEnv({ ...prod, EMBEDDING_PROVIDER: "local_hash" })).toThrow(/local_hash/);
    expect(() => parseEnv({ ...prod, WHATSAPP_PROVIDER: "mock" })).toThrow(/mock/);
  });
  it("requires provider credentials when a provider is selected", () => {
    expect(() => parseEnv({ ...base, LLM_PROVIDER: "anthropic" })).toThrow(/ANTHROPIC_API_KEY/);
    expect(() => parseEnv({ ...base, EMAIL_PROVIDER: "resend" })).toThrow(/RESEND_API_KEY/);
  });
});

describe("CSV export safety", async () => {
  const { csvCell, toCsv } = await import("@/server/services/export");
  it("neutralises spreadsheet formulas and quotes special characters", () => {
    expect(csvCell("=HYPERLINK(\"http://evil\")")).toBe("\"'=HYPERLINK(\"\"http://evil\"\")\"");
    expect(csvCell("+91 98765")).toBe("'+91 98765");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("a,b")).toBe("\"a,b\"");
    expect(csvCell(null)).toBe("");
    expect(csvCell(["x", "y"])).toBe("x; y");
    expect(toCsv(["A", "B"], [[1, "two"]])).toBe("A,B\r\n1,two\r\n");
  });
});
