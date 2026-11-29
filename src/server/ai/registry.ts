import { env, type Env } from "../config/env";
import { logger, errorInfo } from "../observability/logger";
import { metrics } from "../observability/metrics";
import { CircuitBreaker, CircuitOpenError, retry, withTimeout } from "../resilience";
import { AnthropicChat, DEFAULT_ANTHROPIC_MODEL } from "./providers/anthropic";
import { LocalHashEmbeddings } from "./providers/local-hash";
import { OpenAiCompatibleChat, OpenAiCompatibleEmbeddings } from "./providers/openai-compatible";
import {
  AiNotConfiguredError,
  type ChatRequest,
  type ChatResult,
  type EmbeddingKind,
  type EmbeddingProvider,
  type EmbeddingResult,
  type LlmProvider,
} from "./types";

/**
 * Builds providers from configuration and wraps every call with:
 *   timeout -> retry (exponential backoff + jitter, transient errors only)
 *   -> circuit breaker (per provider, per process) -> metrics.
 * Chat requests fall back to the secondary provider when the primary fails or its
 * circuit is open (ADR-008).
 */

interface Wrapped<T> {
  provider: T;
  breaker: CircuitBreaker;
}

interface Registry {
  chat: Wrapped<LlmProvider>[];
  embeddings: Wrapped<EmbeddingProvider> | null;
}

function breakerFor(name: string): CircuitBreaker {
  return new CircuitBreaker(name, {
    failureThreshold: 5,
    cooldownMs: 30_000,
    onStateChange: (state) => {
      metrics.circuitState.set({ breaker: name }, state === "open" ? 1 : 0);
      logger.warn({ breaker: name, state }, "circuit_breaker_state_change");
    },
  });
}

function buildChat(
  kind: Env["LLM_PROVIDER"],
  model: string | undefined,
  baseUrl: string | undefined,
  apiKey: string | undefined,
  e: Env,
  label: string,
): LlmProvider | null {
  if (kind === "anthropic") {
    const key = apiKey ?? e.ANTHROPIC_API_KEY;
    if (!key) return null;
    return new AnthropicChat(key, model ?? DEFAULT_ANTHROPIC_MODEL, e.LLM_TIMEOUT_MS);
  }
  if (kind === "openai_compatible" && baseUrl) {
    return new OpenAiCompatibleChat(baseUrl, model ?? "gpt-4o-mini", apiKey, label);
  }
  return null;
}

function build(): Registry {
  const e = env();
  const chat: Wrapped<LlmProvider>[] = [];
  const primary = buildChat(e.LLM_PROVIDER, e.LLM_MODEL, e.LLM_BASE_URL, e.LLM_API_KEY, e, "primary");
  if (primary) chat.push({ provider: primary, breaker: breakerFor(`llm:${primary.name}:${primary.model}`) });
  const fallback = buildChat(
    e.LLM_FALLBACK_PROVIDER,
    e.LLM_FALLBACK_MODEL,
    e.LLM_FALLBACK_BASE_URL,
    e.LLM_FALLBACK_API_KEY,
    e,
    "fallback",
  );
  if (fallback) chat.push({ provider: fallback, breaker: breakerFor(`llm:${fallback.name}:${fallback.model}`) });

  let embeddings: Wrapped<EmbeddingProvider> | null = null;
  if (e.EMBEDDING_PROVIDER === "openai_compatible" && e.EMBEDDING_BASE_URL) {
    const p = new OpenAiCompatibleEmbeddings(
      e.EMBEDDING_BASE_URL,
      e.EMBEDDING_MODEL ?? "text-embedding-3-small",
      e.EMBEDDING_DIMENSIONS,
      e.EMBEDDING_API_KEY,
      { query: e.EMBEDDING_QUERY_PREFIX, document: e.EMBEDDING_DOCUMENT_PREFIX },
    );
    embeddings = { provider: p, breaker: breakerFor(`embed:${p.model}`) };
  } else if (e.EMBEDDING_PROVIDER === "local_hash") {
    const p = new LocalHashEmbeddings(Math.min(e.EMBEDDING_DIMENSIONS, 1536));
    embeddings = { provider: p, breaker: breakerFor(`embed:${p.model}`) };
  }
  return { chat, embeddings };
}

const g = globalThis as unknown as { __aiRegistry?: Registry };
function registry(): Registry {
  return (g.__aiRegistry ??= build());
}

/** Tests can inject providers. */
export function setAiRegistryForTests(r: { chat?: LlmProvider[]; embeddings?: EmbeddingProvider | null }) {
  g.__aiRegistry = {
    chat: (r.chat ?? []).map((p) => ({ provider: p, breaker: breakerFor(`test:${p.name}:${p.model}`) })),
    embeddings: r.embeddings ? { provider: r.embeddings, breaker: breakerFor(`test-embed:${r.embeddings.model}`) } : null,
  };
}
export function resetAiRegistry() {
  g.__aiRegistry = undefined;
}

export function isChatConfigured(): boolean {
  return registry().chat.length > 0;
}

export function embeddingModelId(): string | null {
  const emb = registry().embeddings;
  return emb ? `${emb.provider.name}:${emb.provider.model}` : null;
}

export function aiStatus() {
  const r = registry();
  return {
    chat: r.chat.map((c) => ({ provider: c.provider.name, model: c.provider.model, circuit: c.breaker.getState() })),
    embeddings: r.embeddings
      ? {
          provider: r.embeddings.provider.name,
          model: r.embeddings.provider.model,
          dimensions: r.embeddings.provider.dimensions,
          circuit: r.embeddings.breaker.getState(),
        }
      : null,
  };
}

export interface GenerateOutcome extends ChatResult {
  latencyMs: number;
  usedFallback: boolean;
  attempts: Array<{ provider: string; model: string; error?: string }>;
}

export async function generate(req: Omit<ChatRequest, "signal">): Promise<GenerateOutcome> {
  const e = env();
  const chain = registry().chat;
  if (chain.length === 0) throw new AiNotConfiguredError("LLM provider");
  const attempts: GenerateOutcome["attempts"] = [];
  let lastErr: unknown;

  for (let i = 0; i < chain.length; i++) {
    const { provider, breaker } = chain[i];
    const started = performance.now();
    try {
      const result = await breaker.exec(() =>
        retry(
          () => withTimeout(e.LLM_TIMEOUT_MS, `${provider.name} chat`, (signal) => provider.chat({ ...req, signal })),
          {
            retries: e.LLM_MAX_RETRIES,
            baseMs: 500,
            capMs: 8000,
            onRetry: (err, attempt, delayMs) =>
              logger.warn({ provider: provider.name, attempt, delayMs, err: errorInfo(err) }, "llm_retry"),
          },
        ),
      );
      const latencyMs = Math.round(performance.now() - started);
      metrics.aiRequests.inc({ provider: provider.name, kind: "chat", outcome: "ok" });
      metrics.aiLatency.observe({ provider: provider.name, kind: "chat" }, latencyMs / 1000);
      metrics.aiTokens.inc({ provider: provider.name, direction: "input" }, result.promptTokens);
      metrics.aiTokens.inc({ provider: provider.name, direction: "output" }, result.completionTokens);
      attempts.push({ provider: provider.name, model: provider.model });
      return { ...result, latencyMs, usedFallback: i > 0, attempts };
    } catch (err) {
      lastErr = err;
      const outcome = err instanceof CircuitOpenError ? "circuit_open" : "error";
      metrics.aiRequests.inc({ provider: provider.name, kind: "chat", outcome });
      attempts.push({ provider: provider.name, model: provider.model, error: (err as Error).message?.slice(0, 200) });
      logger.error({ provider: provider.name, model: provider.model, err: errorInfo(err) }, "llm_call_failed");
    }
  }
  throw lastErr;
}

export async function embed(texts: string[], kind: EmbeddingKind): Promise<EmbeddingResult & { provider: string }> {
  const e = env();
  const emb = registry().embeddings;
  if (!emb) throw new AiNotConfiguredError("Embedding provider");
  const { provider, breaker } = emb;
  const out: number[][] = [];
  let tokens = 0;
  const started = performance.now();
  try {
    for (let i = 0; i < texts.length; i += e.EMBEDDING_BATCH_SIZE) {
      const batch = texts.slice(i, i + e.EMBEDDING_BATCH_SIZE);
      const res = await breaker.exec(() =>
        retry(
          () => withTimeout(e.EMBEDDING_TIMEOUT_MS, "embedding", (signal) => provider.embed(batch, kind, signal)),
          { retries: 3, baseMs: 500, capMs: 8000 },
        ),
      );
      out.push(...res.vectors);
      tokens += res.tokens;
    }
    metrics.aiRequests.inc({ provider: provider.name, kind: "embedding", outcome: "ok" });
    metrics.aiLatency.observe({ provider: provider.name, kind: "embedding" }, (performance.now() - started) / 1000);
    return { vectors: out, tokens, model: `${provider.name}:${provider.model}`, provider: provider.name };
  } catch (err) {
    metrics.aiRequests.inc({ provider: provider.name, kind: "embedding", outcome: "error" });
    throw err;
  }
}

export function estimateCostUsd(promptTokens: number, completionTokens: number): number {
  const e = env();
  return (promptTokens * e.LLM_PRICE_INPUT_PER_MTOK + completionTokens * e.LLM_PRICE_OUTPUT_PER_MTOK) / 1_000_000;
}
