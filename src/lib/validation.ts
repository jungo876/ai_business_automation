import { z } from "zod";
import { LEAD_SOURCES, LEAD_STATUSES } from "./types";

/**
 * Input validation schemas shared by forms (client) and API routes (server).
 * The server ALWAYS re-validates; client validation is only for UX.
 */

// Strip ASCII control characters (except tab/newline) that have no place in user text.
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();

const text = (max: number) => z.string().transform(clean).pipe(z.string().max(max));
const requiredText = (min: number, max: number, label = "This field") =>
  z
    .string({ error: `${label} is required` })
    .transform(clean)
    .pipe(z.string().min(min, `${label} is required`).max(max, `${label} is too long`));

// NOTE: `.nullish()` (not a union with z.undefined()) is required for Zod 4 to treat
// the object key as optional.
const optionalText = (max: number) =>
  z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" ? clean(v) : ""))
    .pipe(z.string().max(max))
    .transform((v) => (v === "" ? null : v));

export const emailSchema = z
  .string()
  .transform((v) => clean(v).toLowerCase())
  .pipe(z.email("Enter a valid email address").max(254));

const optionalEmail = z
  .string()
  .nullish()
  .transform((v) => (typeof v === "string" ? clean(v).toLowerCase() : ""))
  .pipe(z.union([z.literal(""), z.email("Enter a valid email address").max(254)]))
  .transform((v) => (v === "" ? null : v));

/**
 * Phone numbers: accepts Indian 10-digit mobiles (with optional +91/0 prefix) and
 * international E.164 numbers. Normalised to E.164 (+91XXXXXXXXXX for Indian mobiles).
 */
export function normalizePhone(input: string): string | null {
  const digits = input.replace(/[\s\-().]/g, "");
  if (!digits) return null;
  if (/^(?:\+?91|0)?[6-9]\d{9}$/.test(digits)) {
    return "+91" + digits.slice(-10);
  }
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  return null;
}

const optionalPhone = z
  .string()
  .nullish()
  .transform((v, ctx) => {
    if (typeof v !== "string" || clean(v) === "") return null;
    const n = normalizePhone(clean(v));
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Enter a valid phone number (e.g. 98765 43210)" });
      return z.NEVER;
    }
    return n;
  });

const tagsSchema = z
  .array(z.string().transform(clean).pipe(z.string().min(1).max(32)))
  .max(20)
  .default([])
  .transform((tags) => Array.from(new Set(tags.map((t) => t.toLowerCase()))));

export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(72, "Use at most 72 characters")
  .regex(/[a-z]/, "Include a lowercase letter")
  .regex(/[A-Z]/, "Include an uppercase letter")
  .regex(/[0-9]/, "Include a number");

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------
export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, "Password is required").max(200),
});

export const registerSchema = z.object({
  fullName: requiredText(2, 120, "Your name"),
  email: emailSchema,
  password: passwordSchema,
});

export const forgotPasswordSchema = z.object({ email: emailSchema });
export const resetPasswordSchema = z.object({ password: passwordSchema });

export const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);

export const onboardingSchema = z.object({
  businessName: requiredText(2, 120, "Business name"),
  industry: optionalText(80),
  phone: optionalPhone,
  website: optionalText(200),
  city: optionalText(80),
});

// ---------------------------------------------------------------------------
// Leads & customers
// ---------------------------------------------------------------------------
export const leadCreateSchema = z
  .object({
    name: requiredText(1, 120, "Name"),
    email: optionalEmail,
    phone: optionalPhone,
    company: optionalText(160),
    message: optionalText(5000),
    source: z.enum(LEAD_SOURCES).default("manual"),
    status: z.enum(LEAD_STATUSES).default("new"),
    dealValue: z.coerce.number().min(0).max(1e12).nullable().optional(),
    tags: tagsSchema,
    assignedTo: z.uuid().nullable().optional(),
    consentMarketing: z.boolean().default(false),
  })
  .refine((v) => v.email || v.phone, { message: "Provide an email or a phone number", path: ["email"] });

export const leadUpdateSchema = z
  .object({
    name: requiredText(1, 120, "Name"),
    email: optionalEmail,
    phone: optionalPhone,
    company: optionalText(160),
    message: optionalText(5000),
    status: z.enum(LEAD_STATUSES),
    dealValue: z.coerce.number().min(0).max(1e12).nullable(),
    tags: tagsSchema,
    assignedTo: z.uuid().nullable(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const leadListQuerySchema = z.object({
  q: text(100).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
  source: z.enum(LEAD_SOURCES).optional(),
  assignedTo: z.uuid().optional(),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

export const noteSchema = z.object({
  type: z.enum(["note", "call", "meeting"]).default("note"),
  body: requiredText(1, 5000, "Note"),
});

export const publicLeadSchema = z
  .object({
    name: requiredText(1, 120, "Name"),
    email: optionalEmail,
    phone: optionalPhone,
    company: optionalText(160),
    message: optionalText(2000),
    consentMarketing: z.boolean().default(false),
    // Honeypot: real users never fill this hidden field.
    website: z.string().max(200).optional(),
    utm: z.record(z.string().max(40), z.string().max(200)).optional(),
    conversationId: z.uuid().optional(),
  })
  .refine((v) => v.email || v.phone, { message: "Provide an email or a phone number", path: ["email"] });

export const customerSchema = z.object({
  name: requiredText(1, 120, "Name"),
  email: optionalEmail,
  phone: optionalPhone,
  company: optionalText(160),
  address: optionalText(500),
  gstin: z
    .string()
    .nullish()
    .transform((v) => (typeof v === "string" ? clean(v).toUpperCase() : ""))
    .pipe(z.union([z.literal(""), z.string().regex(/^[0-9A-Z]{15}$/, "GSTIN must be 15 characters")]))
    .transform((v) => (v === "" ? null : v)),
  notes: optionalText(5000),
  tags: tagsSchema,
  lifetimeValue: z.coerce.number().min(0).max(1e12).default(0),
});

export const customerUpdateSchema = customerSchema.partial();

// ---------------------------------------------------------------------------
// Public enquiry (marketing site)
// ---------------------------------------------------------------------------
export const enquirySchema = z.object({
  name: requiredText(1, 120, "Name"),
  email: emailSchema,
  phone: optionalPhone,
  company: optionalText(160),
  message: requiredText(5, 5000, "Message"),
  planInterest: z.enum(["starter", "growth", "pro", "enterprise"]).optional(),
  website: z.string().max(200).optional(), // honeypot
});

// ---------------------------------------------------------------------------
// AI / chatbot
// ---------------------------------------------------------------------------
export const chatRequestSchema = z.object({
  message: requiredText(1, 20000, "Message"),
  conversationId: z.uuid().optional(),
  visitorId: z
    .string()
    .regex(/^[A-Za-z0-9_-]{8,64}$/)
    .optional(),
});

export const aiSettingsSchema = z
  .object({
    assistantName: requiredText(1, 60, "Assistant name"),
    welcomeMessage: text(500),
    systemInstructions: text(4000),
    fallbackBehavior: z.enum(["handoff", "general"]),
    temperature: z.coerce.number().min(0).max(1),
    maxAnswerTokens: z.coerce.number().int().min(64).max(2000),
    retrievalTopK: z.coerce.number().int().min(1).max(12),
    minSimilarity: z.coerce.number().min(0).max(1),
    leadCaptureEnabled: z.boolean(),
    widgetEnabled: z.boolean(),
    widgetColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a hex colour like #4f46e5"),
    widgetLanguage: z.enum(["en", "hi"]),
  })
  .partial();

// ---------------------------------------------------------------------------
// Business settings
// ---------------------------------------------------------------------------
const originSchema = z
  .string()
  .transform(clean)
  .pipe(z.url({ protocol: /^https?$/, error: "Use a full http(s) URL, e.g. https://www.example.in" }).max(200))
  .transform((u) => new URL(u).origin);

export const tenantSettingsSchema = z
  .object({
    name: requiredText(2, 120, "Business name"),
    phone: optionalPhone,
    email: optionalEmail,
    website: optionalText(200),
    address: optionalText(500),
    city: optionalText(80),
    industry: optionalText(80),
    notifyEmails: z.array(emailSchema).max(10),
    allowedOrigins: z.array(originSchema).max(20),
  })
  .partial();

export const inviteSchema = z.object({
  email: emailSchema,
  role: z.enum(["admin", "member"]),
});

export const memberRoleSchema = z.object({ role: z.enum(["owner", "admin", "member"]) });

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------
const templateText = (max: number) => text(max).pipe(z.string().min(1));

export const workflowStepSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("wait"), minutes: z.coerce.number().int().min(1).max(60 * 24 * 30) }),
  z.object({
    type: z.literal("send_email"),
    to: z.enum(["lead", "team"]),
    subject: templateText(200),
    body: templateText(5000),
  }),
  z.object({
    type: z.literal("send_whatsapp"),
    templateName: z.string().regex(/^[a-z0-9_]{1,512}$/, "Use the approved WhatsApp template name"),
    languageCode: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default("en"),
    params: z.array(text(200)).max(10).default([]),
  }),
  z.object({ type: z.literal("update_status"), status: z.enum(LEAD_STATUSES) }),
  z.object({ type: z.literal("add_note"), body: templateText(2000) }),
]);
export type WorkflowStep = z.infer<typeof workflowStepSchema>;

export const workflowSchema = z.object({
  name: requiredText(1, 120, "Name"),
  description: text(1000).default(""),
  trigger: z.enum(["lead.created", "lead.status_changed"]),
  conditions: z
    .object({
      sources: z.array(z.enum(LEAD_SOURCES)).max(10).optional(),
      statuses: z.array(z.enum(LEAD_STATUSES)).max(10).optional(),
      toStatus: z.enum(LEAD_STATUSES).optional(),
    })
    .default({}),
  steps: z.array(workflowStepSchema).min(1, "Add at least one step").max(20),
  isActive: z.boolean().default(true),
});
export type WorkflowInput = z.infer<typeof workflowSchema>;

// ---------------------------------------------------------------------------
// Platform admin
// ---------------------------------------------------------------------------
export const adminTenantUpdateSchema = z.object({
  planId: z.string().regex(/^[a-z0-9_-]{2,32}$/).optional(),
  status: z.enum(["trial", "active", "past_due", "suspended", "cancelled"]).optional(),
  trialEndsAt: z.iso.datetime().optional(),
});

export const planSchema = z.object({
  id: z.string().regex(/^[a-z0-9_-]{2,32}$/),
  name: requiredText(1, 60, "Name"),
  description: text(500).default(""),
  priceInrMonthly: z.coerce.number().int().min(0).max(10_000_000),
  limits: z.object({
    leads_per_month: z.number().int().min(0).nullable(),
    documents: z.number().int().min(0).nullable(),
    storage_mb: z.number().int().min(0).nullable(),
    ai_messages_per_month: z.number().int().min(0).nullable(),
    members: z.number().int().min(1).nullable(),
    workflows: z.number().int().min(0).nullable(),
    whatsapp_enabled: z.boolean(),
  }),
  features: z.array(text(120)).max(20).default([]),
  isActive: z.boolean().default(true),
  isPublic: z.boolean().default(true),
  sortOrder: z.coerce.number().int().min(0).max(1000).default(0),
});

/** Flatten zod issues into { field: message } for forms. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Inbox, channels, appointments
// ---------------------------------------------------------------------------
export const inboxReplySchema = z.object({ text: requiredText(1, 4000, "Message") });

export const conversationPatchSchema = z
  .object({
    mode: z.enum(["bot", "human"]),
    status: z.enum(["open", "closed"]),
    assignedTo: z.uuid().nullable(),
    needsAttention: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const channelAccountSchema = z.object({
  phoneNumberId: z.string().regex(/^\d{5,30}$/, "Phone number ID is the numeric ID from Meta (WhatsApp Manager → API Setup)"),
  displayPhone: optionalPhone,
  botEnabled: z.boolean().default(true),
});

export const appointmentSchema = z
  .object({
    leadId: z.uuid().nullable().optional(),
    title: requiredText(1, 160, "Title"),
    customerName: optionalText(120),
    customerPhone: optionalPhone,
    customerEmail: optionalEmail,
    startsAt: z.iso.datetime({ offset: true }),
    durationMinutes: z.coerce.number().int().min(5).max(600).default(30),
    notes: optionalText(2000),
    assignedTo: z.uuid().nullable().optional(),
  })
  .refine((v) => v.leadId || v.customerName, { message: "Choose a lead or enter the customer's name", path: ["customerName"] });

export const appointmentUpdateSchema = z
  .object({
    title: requiredText(1, 160, "Title"),
    startsAt: z.iso.datetime({ offset: true }),
    durationMinutes: z.coerce.number().int().min(5).max(600),
    status: z.enum(["scheduled", "completed", "cancelled", "no_show"]),
    notes: optionalText(2000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });
