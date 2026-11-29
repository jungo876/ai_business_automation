/** Provider-neutral AI interfaces. Implementations live in ./providers. */

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  system: string;
  messages: ChatTurn[];
  maxTokens: number;
  temperature: number;
  signal?: AbortSignal;
}

export interface ChatResult {
  text: string;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  /** "stop" | "length" | "refusal" | provider-specific */
  finishReason: string;
}

export interface LlmProvider {
  readonly name: string;
  readonly model: string;
  chat(req: ChatRequest): Promise<ChatResult>;
}

export type EmbeddingKind = "query" | "document";

export interface EmbeddingResult {
  vectors: number[][];
  tokens: number;
  model: string;
}

export interface EmbeddingProvider {
  readonly name: string;
  readonly model: string;
  readonly dimensions: number;
  embed(texts: string[], kind: EmbeddingKind, signal?: AbortSignal): Promise<EmbeddingResult>;
}

export class AiNotConfiguredError extends Error {
  constructor(what: string) {
    super(`${what} is not configured`);
    this.name = "AiNotConfiguredError";
  }
}
