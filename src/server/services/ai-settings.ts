import type { z } from "zod";
import { withUserTx } from "../db/client";
import { notFound } from "../http/errors";
import { audit } from "./audit";
import { assertCanManage, type Actor } from "./context";
import { invalidateWidgetCache } from "./tenants";
import type { aiSettingsSchema } from "@/lib/validation";

export interface AiSettings {
  assistantName: string;
  welcomeMessage: string;
  systemInstructions: string;
  fallbackBehavior: "handoff" | "general";
  temperature: number;
  maxAnswerTokens: number;
  retrievalTopK: number;
  minSimilarity: number;
  leadCaptureEnabled: boolean;
  widgetEnabled: boolean;
  widgetColor: string;
  widgetLanguage: "en" | "hi";
  updatedAt: string;
}

interface Row {
  assistant_name: string;
  welcome_message: string;
  system_instructions: string;
  fallback_behavior: "handoff" | "general";
  temperature: string;
  max_answer_tokens: number;
  retrieval_top_k: number;
  min_similarity: string;
  lead_capture_enabled: boolean;
  widget_enabled: boolean;
  widget_color: string;
  widget_language: "en" | "hi";
  updated_at: Date;
}

const map = (r: Row): AiSettings => ({
  assistantName: r.assistant_name,
  welcomeMessage: r.welcome_message,
  systemInstructions: r.system_instructions,
  fallbackBehavior: r.fallback_behavior,
  temperature: Number(r.temperature),
  maxAnswerTokens: r.max_answer_tokens,
  retrievalTopK: r.retrieval_top_k,
  minSimilarity: Number(r.min_similarity),
  leadCaptureEnabled: r.lead_capture_enabled,
  widgetEnabled: r.widget_enabled,
  widgetColor: r.widget_color,
  widgetLanguage: r.widget_language,
  updatedAt: r.updated_at.toISOString(),
});

const COLS = `assistant_name, welcome_message, system_instructions, fallback_behavior, temperature::text,
  max_answer_tokens, retrieval_top_k, min_similarity::text, lead_capture_enabled, widget_enabled, widget_color, widget_language, updated_at`;

export async function getAiSettings(actor: Actor): Promise<AiSettings> {
  const rows = await withUserTx(actor.user, (tx) => tx<Row[]>`
    select ${tx.unsafe(COLS)} from app.ai_settings where tenant_id = ${actor.tenantId}`);
  if (!rows[0]) throw notFound("AI settings");
  return map(rows[0]);
}

export async function updateAiSettings(actor: Actor, patch: z.infer<typeof aiSettingsSchema>): Promise<AiSettings> {
  assertCanManage(actor);
  const result = await withUserTx(actor.user, async (tx) => {
    const columns: Record<string, unknown> = {};
    if (patch.assistantName !== undefined) columns.assistant_name = patch.assistantName;
    if (patch.welcomeMessage !== undefined) columns.welcome_message = patch.welcomeMessage;
    if (patch.systemInstructions !== undefined) columns.system_instructions = patch.systemInstructions;
    if (patch.fallbackBehavior !== undefined) columns.fallback_behavior = patch.fallbackBehavior;
    if (patch.temperature !== undefined) columns.temperature = patch.temperature;
    if (patch.maxAnswerTokens !== undefined) columns.max_answer_tokens = patch.maxAnswerTokens;
    if (patch.retrievalTopK !== undefined) columns.retrieval_top_k = patch.retrievalTopK;
    if (patch.minSimilarity !== undefined) columns.min_similarity = patch.minSimilarity;
    if (patch.leadCaptureEnabled !== undefined) columns.lead_capture_enabled = patch.leadCaptureEnabled;
    if (patch.widgetEnabled !== undefined) columns.widget_enabled = patch.widgetEnabled;
    if (patch.widgetColor !== undefined) columns.widget_color = patch.widgetColor;
    if (patch.widgetLanguage !== undefined) columns.widget_language = patch.widgetLanguage;
    columns.updated_by = actor.user.userId;

    const keys = Object.keys(columns);
    const rows = await tx<Row[]>`
      update app.ai_settings set ${tx(columns, ...keys)}
      where tenant_id = ${actor.tenantId}
      returning ${tx.unsafe(COLS)}`;
    if (!rows[0]) throw notFound("AI settings");
    await audit(tx, {
      tenantId: actor.tenantId,
      actorUserId: actor.user.userId,
      actorType: "user",
      action: "ai_settings.update",
      entityType: "ai_settings",
      entityId: actor.tenantId,
      ipHash: actor.ipHash,
      metadata: { fields: keys.filter((k) => k !== "updated_by") },
    });
    return map(rows[0]);
  });
  invalidateWidgetCache();
  return result;
}

export async function aiUsageSummary(actor: Actor, days = 30) {
  return withUserTx(actor.user, async (tx) => {
    const [summary] = await tx<
      { requests: number; failures: number; prompt_tokens: string; completion_tokens: string; cost_usd: string; p50: number | null; p95: number | null }[]
    >`
      select count(*)::int as requests,
             count(*) filter (where not success)::int as failures,
             coalesce(sum(prompt_tokens), 0)::text as prompt_tokens,
             coalesce(sum(completion_tokens), 0)::text as completion_tokens,
             coalesce(sum(cost_usd), 0)::text as cost_usd,
             percentile_cont(0.5) within group (order by latency_ms) filter (where kind = 'chat' and success) as p50,
             percentile_cont(0.95) within group (order by latency_ms) filter (where kind = 'chat' and success) as p95
      from app.ai_usage
      where tenant_id = ${actor.tenantId} and created_at > now() - make_interval(days => ${days})`;
    const outcomes = await tx<{ outcome: string; count: number }[]>`
      select outcome, count(*)::int as count from app.messages
      where tenant_id = ${actor.tenantId} and role = 'assistant' and created_at > now() - make_interval(days => ${days})
      group by outcome`;
    return {
      requests: summary.requests,
      failures: summary.failures,
      promptTokens: Number(summary.prompt_tokens),
      completionTokens: Number(summary.completion_tokens),
      costUsd: Number(summary.cost_usd),
      latencyP50Ms: summary.p50 === null ? null : Math.round(summary.p50),
      latencyP95Ms: summary.p95 === null ? null : Math.round(summary.p95),
      outcomes,
    };
  });
}
