import { Badge, type BadgeTone } from "@/components/ui/feedback";
import { LEAD_SOURCE_LABELS, LEAD_STATUS_LABELS, type LeadSource, type LeadStatus } from "@/lib/types";

const STATUS_TONE: Record<LeadStatus, BadgeTone> = {
  new: "blue",
  contacted: "violet",
  qualified: "brand",
  proposal: "amber",
  won: "green",
  lost: "gray",
};

export function StatusBadge({ status }: { status: LeadStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{LEAD_STATUS_LABELS[status]}</Badge>;
}

export function SourceBadge({ source }: { source: LeadSource }) {
  return <Badge tone="gray">{LEAD_SOURCE_LABELS[source]}</Badge>;
}

export const STATUS_COLORS: Record<LeadStatus, string> = {
  new: "#0ea5e9",
  contacted: "#8b5cf6",
  qualified: "#6366f1",
  proposal: "#f59e0b",
  won: "#10b981",
  lost: "#94a3b8",
};
