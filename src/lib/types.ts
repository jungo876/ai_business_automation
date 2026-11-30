/** Types shared by client and server code. Keep free of server-only imports. */

export type TenantRole = "owner" | "admin" | "member";

export const LEAD_STATUSES = ["new", "contacted", "qualified", "proposal", "won", "lost"] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const LEAD_SOURCES = ["website_form", "chatbot", "manual", "import", "whatsapp", "api"] as const;
export type LeadSource = (typeof LEAD_SOURCES)[number];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  proposal: "Proposal sent",
  won: "Won",
  lost: "Lost",
};

export const LEAD_SOURCE_LABELS: Record<LeadSource, string> = {
  website_form: "Website form",
  chatbot: "Chatbot",
  manual: "Manual",
  import: "Import",
  whatsapp: "WhatsApp",
  api: "API",
};

export interface PlanLimits {
  leads_per_month?: number | null;
  documents?: number | null;
  storage_mb?: number | null;
  ai_messages_per_month?: number | null;
  members?: number | null;
  workflows?: number | null;
  whatsapp_enabled?: boolean;
}

export interface Lead {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  message: string | null;
  source: LeadSource;
  status: LeadStatus;
  dealValue: number | null;
  tags: string[];
  assignedTo: string | null;
  assigneeName: string | null;
  customerId: string | null;
  consentMarketing: boolean;
  lastActivityAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface Activity {
  id: string;
  type: string;
  body: string;
  metadata: Record<string, unknown>;
  actorName: string | null;
  createdAt: string;
}

export interface Customer {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  company: string | null;
  address: string | null;
  gstin: string | null;
  notes: string | null;
  tags: string[];
  lifetimeValue: number;
  leadId: string | null;
  createdAt: string;
}

export interface DocumentInfo {
  id: string;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  status: "pending" | "processing" | "ready" | "failed";
  error: string | null;
  chunkCount: number;
  tokenCount: number;
  createdAt: string;
}

export interface ChatSource {
  index: number;
  documentId: string;
  chunkId: string;
  title: string;
  snippet: string;
  score: number;
}

export type ChatOutcome = "ok" | "degraded" | "refused" | "error" | "no_context" | "human";

export interface ChatReply {
  conversationId: string;
  messageId: string;
  answer: string;
  sources: ChatSource[];
  outcome: ChatOutcome;
  offerLeadCapture: boolean;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface ApiErrorBody {
  error: { code: string; message: string; requestId?: string; details?: unknown };
}
