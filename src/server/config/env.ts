import { z } from "zod";

/**
 * Server-side environment validation.
 *
 * All configuration is read once, validated with zod and exposed as a typed object.
 * In production, missing security-critical settings fail fast at startup instead of
 * silently degrading. Nothing in this file may be imported by client components.
 */

const bool = (def: boolean) =>
  z
    .enum(["true", "false", "1", "0"])
    .optional()
    .transform((v) => (v === undefined ? def : v === "true" || v === "1"));

const int = (def: number, min = 0, max = Number.MAX_SAFE_INTEGER) =>
  z.coerce.number().int().min(min).max(max).default(def);

const optionalUrl = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined))
  .pipe(z.url().optional());

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() ? v.trim() : undefined));

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    APP_ENV: z.enum(["development", "test", "staging", "production"]).default("development"),
    APP_URL: z.url().default("http://localhost:3000"),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

    // --- Database (direct Postgres; Supabase pooler supported) ---
    DATABASE_URL: z.string().min(1),
    DATABASE_POOL_MAX: int(10, 1, 200),
    DATABASE_STATEMENT_TIMEOUT_MS: int(15000, 1000, 600000),
    // Set to false when connecting through a transaction-mode pooler (Supavisor :6543 / PgBouncer).
    DATABASE_PREPARED_STATEMENTS: bool(true),
    DATABASE_SSL: z.enum(["disable", "require", "prefer"]).default("disable"),

    // --- Supabase (auth + storage) ---
    NEXT_PUBLIC_SUPABASE_URL: z.url(),
    NEXT_PUBLIC_SUPABASE_ANON_KEY: z.string().min(20),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),

    // --- Redis (distributed rate limiting) ---
    REDIS_URL: optionalString,
    RATE_LIMIT_ENABLED: bool(true),
    // JSON overrides, e.g. {"public_chat":{"limit":10,"windowSec":60}}
    RATE_LIMIT_OVERRIDES: optionalString,
    // Only enable behind a reverse proxy / load balancer you control (see SECURITY.md).
    TRUST_PROXY_HEADERS: bool(false),
    TRUSTED_PROXY_HOPS: int(1, 1, 10),
    CLIENT_IP_HEADER: optionalString,
    // Secret for signing widget embed tokens. Defaults to a key derived from the service key.
    WIDGET_TOKEN_SECRET: optionalString,

    // --- LLM ---
    LLM_PROVIDER: z.enum(["anthropic", "openai_compatible", "none"]).default("none"),
    LLM_MODEL: optionalString,
    LLM_BASE_URL: optionalUrl,
    LLM_API_KEY: optionalString,
    LLM_FALLBACK_PROVIDER: z.enum(["anthropic", "openai_compatible", "none"]).default("none"),
    LLM_FALLBACK_MODEL: optionalString,
    LLM_FALLBACK_BASE_URL: optionalUrl,
    LLM_FALLBACK_API_KEY: optionalString,
    ANTHROPIC_API_KEY: optionalString,
    LLM_TIMEOUT_MS: int(30000, 1000, 300000),
    LLM_MAX_RETRIES: int(2, 0, 6),
    // USD per million tokens, for cost estimation only.
    LLM_PRICE_INPUT_PER_MTOK: z.coerce.number().min(0).default(0),
    LLM_PRICE_OUTPUT_PER_MTOK: z.coerce.number().min(0).default(0),

    // --- Embeddings ---
    EMBEDDING_PROVIDER: z.enum(["openai_compatible", "local_hash", "none"]).default("none"),
    EMBEDDING_MODEL: optionalString,
    EMBEDDING_BASE_URL: optionalUrl,
    EMBEDDING_API_KEY: optionalString,
    EMBEDDING_DIMENSIONS: int(1536, 64, 1536),
    EMBEDDING_QUERY_PREFIX: z.string().default(""),
    EMBEDDING_DOCUMENT_PREFIX: z.string().default(""),
    EMBEDDING_BATCH_SIZE: int(32, 1, 256),
    EMBEDDING_TIMEOUT_MS: int(30000, 1000, 300000),

    // --- AI guardrails ---
    AI_USER_DAILY_MESSAGE_LIMIT: int(200, 1, 100000),
    AI_MAX_INPUT_CHARS: int(2000, 100, 20000),
    AI_HISTORY_MESSAGES: int(6, 0, 30),
    CONVERSATION_RETENTION_DAYS: int(180, 1, 3650),

    // --- Storage ---
    STORAGE_DRIVER: z.enum(["supabase", "local"]).default("supabase"),
    STORAGE_BUCKET: z.string().default("documents"),
    STORAGE_LOCAL_DIR: z.string().default("./.data/uploads"),
    UPLOAD_MAX_BYTES: int(10 * 1024 * 1024, 1024, 50 * 1024 * 1024),

    // --- File scanning ---
    CLAMAV_HOST: optionalString,
    CLAMAV_PORT: int(3310, 1, 65535),
    CLAMAV_REQUIRED: bool(false),

    // --- Email ---
    EMAIL_PROVIDER: z.enum(["resend", "smtp", "console"]).default("console"),
    EMAIL_FROM: z.string().default("Sahayak AI <no-reply@localhost>"),
    RESEND_API_KEY: optionalString,
    SMTP_HOST: optionalString,
    SMTP_PORT: int(587, 1, 65535),
    SMTP_USER: optionalString,
    SMTP_PASSWORD: optionalString,
    SMTP_SECURE: bool(false),

    // --- WhatsApp (Meta Cloud API) ---
    WHATSAPP_PROVIDER: z.enum(["meta", "mock", "none"]).default("none"),
    WHATSAPP_ACCESS_TOKEN: optionalString,
    WHATSAPP_PHONE_NUMBER_ID: optionalString,
    WHATSAPP_API_VERSION: z.string().default("v21.0"),
    WHATSAPP_APP_SECRET: optionalString,
    WHATSAPP_VERIFY_TOKEN: optionalString,

    // --- Jobs ---
    JOB_RUNNER: z.enum(["worker", "inline"]).default("worker"),
    WORKER_CONCURRENCY: int(4, 1, 64),
    WORKER_POLL_INTERVAL_MS: int(1500, 100, 60000),
    JOB_LEASE_SECONDS: int(600, 30, 7200),
    CRON_SECRET: optionalString,

    // --- Observability ---
    METRICS_TOKEN: optionalString,
    ALERT_WEBHOOK_URL: optionalUrl,
    // Salt for hashing IPs in audit logs (privacy: raw IPs are never stored).
    IP_HASH_SALT: z.string().default("dev-only-salt-change-me"),

    // --- Platform ---
    PLATFORM_ADMIN_EMAILS: z
      .string()
      .default("")
      .transform((v) =>
        v
          .split(",")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean),
      ),
    ENQUIRY_NOTIFY_EMAIL: optionalString,
  })
  .superRefine((env, ctx) => {
    const prodLike = env.APP_ENV === "production" || env.APP_ENV === "staging";
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message });

    if (env.LLM_PROVIDER === "anthropic" && !(env.ANTHROPIC_API_KEY || env.LLM_API_KEY)) {
      issue("ANTHROPIC_API_KEY", "required when LLM_PROVIDER=anthropic");
    }
    if (env.LLM_PROVIDER === "openai_compatible" && !env.LLM_BASE_URL) {
      issue("LLM_BASE_URL", "required when LLM_PROVIDER=openai_compatible");
    }
    if (env.LLM_FALLBACK_PROVIDER === "openai_compatible" && !env.LLM_FALLBACK_BASE_URL) {
      issue("LLM_FALLBACK_BASE_URL", "required when LLM_FALLBACK_PROVIDER=openai_compatible");
    }
    if (env.EMBEDDING_PROVIDER === "openai_compatible" && !env.EMBEDDING_BASE_URL) {
      issue("EMBEDDING_BASE_URL", "required when EMBEDDING_PROVIDER=openai_compatible");
    }
    if (env.EMAIL_PROVIDER === "resend" && !env.RESEND_API_KEY) {
      issue("RESEND_API_KEY", "required when EMAIL_PROVIDER=resend");
    }
    if (env.EMAIL_PROVIDER === "smtp" && !env.SMTP_HOST) {
      issue("SMTP_HOST", "required when EMAIL_PROVIDER=smtp");
    }
    if (env.WHATSAPP_PROVIDER === "meta") {
      for (const k of ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_APP_SECRET"] as const) {
        if (!env[k]) issue(k, "required when WHATSAPP_PROVIDER=meta");
      }
    }

    if (prodLike) {
      if (!env.REDIS_URL && env.RATE_LIMIT_ENABLED) {
        issue("REDIS_URL", "required in staging/production: in-memory rate limits do not work across instances");
      }
      if (env.IP_HASH_SALT === "dev-only-salt-change-me" || env.IP_HASH_SALT.length < 16) {
        issue("IP_HASH_SALT", "set a random value of at least 16 characters in staging/production");
      }
      if (!env.CRON_SECRET || env.CRON_SECRET.length < 24) {
        issue("CRON_SECRET", "set a random value of at least 24 characters in staging/production");
      }
      if (env.EMBEDDING_PROVIDER === "local_hash") {
        issue("EMBEDDING_PROVIDER", "local_hash is a development/test embedding and must not be used in production");
      }
      if (env.WHATSAPP_PROVIDER === "mock") {
        issue("WHATSAPP_PROVIDER", "mock provider is for development only");
      }
      if (env.STORAGE_DRIVER === "local") {
        issue("STORAGE_DRIVER", "local storage does not work with multiple instances; use supabase");
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | undefined;

export function parseEnv(source: Record<string, string | undefined>): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const details = result.error.issues
      .map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}

export function env(): Env {
  if (!cached) cached = parseEnv(process.env);
  return cached;
}

/** For tests only. */
export function resetEnvCache(): void {
  cached = undefined;
}
