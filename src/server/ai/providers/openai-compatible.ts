import { z } from "zod";
import { UpstreamError, isTransientStatus } from "../../resilience";
import type {
  ChatRequest,
  ChatResult,
  EmbeddingKind,
  EmbeddingProvider,
  EmbeddingResult,
  LlmProvider,
} from "../types";

/**
 * OpenAI-compatible Chat Completions + Embeddings client (plain fetch).
 * Works with OpenAI, Groq, OpenRouter, Together, Fireworks, Google Gemini's OpenAI
 * endpoint, vLLM and local Ollama (http://127.0.0.1:11434/v1).
 *
 * Provider responses are validated with zod: a malformed upstream response is treated
 * as an error instead of propagating `undefined` into the app.
 */

const ChatResponse = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        message: z.object({ content: z.string().nullable().optional() }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .min(1),
  usage: z
    .object({ prompt_tokens: z.number().optional(), completion_tokens: z.number().optional() })
    .optional(),
});

const EmbeddingResponse = z.object({
  model: z.string().optional(),
  data: z.array(z.object({ index: z.number().optional(), embedding: z.array(z.number()) })).min(1),
  usage: z.object({ prompt_tokens: z.number().optional(), total_tokens: z.number().optional() }).optional(),
});

function parseRetryAfter(res: Response): number | undefined {
  const h = res.headers.get("retry-after");
  if (!h) return undefined;
  const s = Number(h);
  if (Number.isFinite(s)) return s * 1000;
  const d = Date.parse(h);
  return Number.isNaN(d) ? undefined : Math.max(0, d - Date.now());
}

async function post(url: string, apiKey: string | undefined, body: unknown, signal?: AbortSignal): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (signal?.aborted) throw err;
    throw new UpstreamError(`Network error calling ${new URL(url).host}: ${(err as Error).message}`, undefined, true);
  }
  if (!res.ok) {
    // Never include the upstream body verbatim in user-facing errors; keep it short for logs.
    const detail = (await res.text().catch(() => "")).slice(0, 300);
    throw new UpstreamError(
      `Upstream ${new URL(url).host} returned ${res.status}: ${detail}`,
      res.status,
      isTransientStatus(res.status),
      parseRetryAfter(res),
    );
  }
  try {
    return await res.json();
  } catch {
    throw new UpstreamError("Upstream returned invalid JSON", res.status, true);
  }
}

export class OpenAiCompatibleChat implements LlmProvider {
  readonly name: string;
  constructor(
    private readonly baseUrl: string,
    readonly model: string,
    private readonly apiKey?: string,
    name = "openai_compatible",
  ) {
    this.name = name;
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    const json = await post(
      `${this.baseUrl.replace(/\/$/, "")}/chat/completions`,
      this.apiKey,
      {
        model: this.model,
        messages: [{ role: "system", content: req.system }, ...req.messages],
        max_tokens: req.maxTokens,
        temperature: req.temperature,
        stream: false,
      },
      req.signal,
    );
    const parsed = ChatResponse.safeParse(json);
    if (!parsed.success) throw new UpstreamError("Unexpected chat response shape from provider", 502, true);
    const choice = parsed.data.choices[0];
    return {
      text: (choice.message.content ?? "").trim(),
      provider: this.name,
      model: parsed.data.model ?? this.model,
      promptTokens: parsed.data.usage?.prompt_tokens ?? 0,
      completionTokens: parsed.data.usage?.completion_tokens ?? 0,
      finishReason: choice.finish_reason ?? "stop",
    };
  }
}

export class OpenAiCompatibleEmbeddings implements EmbeddingProvider {
  readonly name = "openai_compatible";
  constructor(
    private readonly baseUrl: string,
    readonly model: string,
    readonly dimensions: number,
    private readonly apiKey: string | undefined,
    private readonly prefixes: { query: string; document: string },
  ) {}

  async embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<EmbeddingResult> {
    const prefix = kind === "query" ? this.prefixes.query : this.prefixes.document;
    const body: Record<string, unknown> = {
      model: this.model,
      input: texts.map((t) => prefix + t),
    };
    // OpenAI text-embedding-3-* support shortening; other providers ignore unknown fields
    // poorly, so only send it for OpenAI-hosted models.
    if (/text-embedding-3/.test(this.model)) body.dimensions = this.dimensions;
    const json = await post(`${this.baseUrl.replace(/\/$/, "")}/embeddings`, this.apiKey, body, signal);
    const parsed = EmbeddingResponse.safeParse(json);
    if (!parsed.success) throw new UpstreamError("Unexpected embedding response shape from provider", 502, true);
    const data = [...parsed.data.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (data.length !== texts.length) throw new UpstreamError("Embedding count mismatch", 502, true);
    for (const d of data) {
      if (d.embedding.length !== this.dimensions) {
        throw new UpstreamError(
          `Embedding dimension ${d.embedding.length} != configured EMBEDDING_DIMENSIONS=${this.dimensions}`,
          400,
          false,
        );
      }
    }
    return {
      vectors: data.map((d) => d.embedding),
      tokens: parsed.data.usage?.total_tokens ?? parsed.data.usage?.prompt_tokens ?? 0,
      model: this.model,
    };
  }
}
