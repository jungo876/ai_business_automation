import Anthropic from "@anthropic-ai/sdk";
import { UpstreamError, isTransientStatus } from "../../resilience";
import type { ChatRequest, ChatResult, LlmProvider } from "../types";

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";

/**
 * Claude via the official Anthropic SDK.
 *
 * - SDK retries are disabled (maxRetries: 0): our retry/circuit-breaker layer owns
 *   retries so behaviour is uniform across providers.
 * - Effort is "low": customer-support Q&A over retrieved context does not benefit
 *   from deep reasoning, and low effort keeps latency and cost down. Claude Opus 5.5
 *   always thinks adaptively (thinking cannot be disabled), so max_tokens leaves room
 *   for thinking on top of the visible answer; answer length is set in the prompt.
 * - Server-side refusal fallbacks are enabled ("default" routing) for Claude 5.x models.
 * - `stop_reason: "refusal"` is surfaced as finishReason "refusal".
 * - Temperature is not sent: current Claude models reject sampling parameters.
 */
export class AnthropicChat implements LlmProvider {
  readonly name = "anthropic";
  private client: Anthropic;

  constructor(
    apiKey: string,
    readonly model: string = DEFAULT_ANTHROPIC_MODEL,
    timeoutMs = 30_000,
  ) {
    this.client = new Anthropic({ apiKey, maxRetries: 0, timeout: timeoutMs });
  }

  private supportsServerFallback(): boolean {
    return /^claude-(opus-5|fable-5|sonnet-5-5)/.test(this.model);
  }

  async chat(req: ChatRequest): Promise<ChatResult> {
    try {
      const maxTokens = Math.max(4096, req.maxTokens * 4);
      const response = await this.client.beta.messages.create(
        {
          model: this.model,
          max_tokens: maxTokens,
          system: req.system,
          messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
          output_config: { effort: "low" },
          ...(this.supportsServerFallback()
            ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
            : {}),
        },
        { signal: req.signal },
      );

      const text = response.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("")
        .trim();

      return {
        text,
        provider: this.name,
        model: response.model,
        promptTokens:
          (response.usage.input_tokens ?? 0) +
          (response.usage.cache_read_input_tokens ?? 0) +
          (response.usage.cache_creation_input_tokens ?? 0),
        completionTokens: response.usage.output_tokens ?? 0,
        finishReason:
          response.stop_reason === "refusal"
            ? "refusal"
            : response.stop_reason === "max_tokens"
              ? "length"
              : "stop",
      };
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        const status = typeof err.status === "number" ? err.status : undefined;
        const retryAfter = Number(err.headers?.get?.("retry-after"));
        throw new UpstreamError(
          `Anthropic API error ${status ?? "network"}: ${err.message.slice(0, 200)}`,
          status,
          isTransientStatus(status),
          Number.isFinite(retryAfter) ? retryAfter * 1000 : undefined,
        );
      }
      throw err;
    }
  }
}
