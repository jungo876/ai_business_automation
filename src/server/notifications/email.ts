import nodemailer, { type Transporter } from "nodemailer";
import { env } from "../config/env";
import { logger } from "../observability/logger";
import { UpstreamError, isTransientStatus } from "../resilience";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Stable id for this logical message; providers that support it dedupe retries. */
  idempotencyKey: string;
}

export interface SendResult {
  providerMessageId: string;
  /** false when the provider does not actually deliver (console/mock). */
  delivered: boolean;
}

export interface EmailProvider {
  readonly name: string;
  send(msg: EmailMessage): Promise<SendResult>;
}

/** Resend HTTP API. Supports Idempotency-Key, so retries never double-send. */
class ResendProvider implements EmailProvider {
  readonly name = "resend";
  constructor(
    private readonly apiKey: string,
    private readonly from: string,
  ) {}

  async send(msg: EmailMessage): Promise<SendResult> {
    let res: Response;
    try {
      res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          authorization: `Bearer ${this.apiKey}`,
          "content-type": "application/json",
          "idempotency-key": msg.idempotencyKey.slice(0, 256),
        },
        body: JSON.stringify({ from: this.from, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new UpstreamError(`Resend network error: ${(err as Error).message}`, undefined, true);
    }
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 300);
      throw new UpstreamError(`Resend ${res.status}: ${body}`, res.status, isTransientStatus(res.status));
    }
    const json = (await res.json().catch(() => ({}))) as { id?: string };
    return { providerMessageId: json.id ?? "unknown", delivered: true };
  }
}

/** Any SMTP server (Gmail/Workspace, Zoho, Brevo, Amazon SES SMTP, Mailpit locally). */
class SmtpProvider implements EmailProvider {
  readonly name = "smtp";
  private transport: Transporter;
  constructor(private readonly from: string) {
    const e = env();
    this.transport = nodemailer.createTransport({
      host: e.SMTP_HOST,
      port: e.SMTP_PORT,
      secure: e.SMTP_SECURE,
      auth: e.SMTP_USER ? { user: e.SMTP_USER, pass: e.SMTP_PASSWORD } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  }

  async send(msg: EmailMessage): Promise<SendResult> {
    try {
      const host = new URL(env().APP_URL).hostname;
      const info = await this.transport.sendMail({
        from: this.from,
        to: msg.to,
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        // Deterministic Message-ID lets receiving servers dedupe an at-least-once retry.
        messageId: `<${msg.idempotencyKey.replace(/[^A-Za-z0-9.-]/g, ".")}@${host}>`,
      });
      return { providerMessageId: info.messageId ?? "unknown", delivered: true };
    } catch (err) {
      const code = (err as { responseCode?: number }).responseCode;
      // 5xx SMTP replies are permanent (bad address etc.); connection errors are transient.
      throw new UpstreamError(`SMTP error: ${(err as Error).message}`, code, code === undefined || code < 500);
    }
  }
}

/** Development only: logs the email, delivers nothing. */
class ConsoleProvider implements EmailProvider {
  readonly name = "console";
  async send(msg: EmailMessage): Promise<SendResult> {
    logger.info({ to: msg.to, subject: msg.subject, chars: msg.text.length }, "email_console_provider_not_delivered");
    return { providerMessageId: `console-${msg.idempotencyKey}`, delivered: false };
  }
}

let provider: EmailProvider | undefined;

export function emailProvider(): EmailProvider {
  if (!provider) {
    const e = env();
    provider =
      e.EMAIL_PROVIDER === "resend" && e.RESEND_API_KEY
        ? new ResendProvider(e.RESEND_API_KEY, e.EMAIL_FROM)
        : e.EMAIL_PROVIDER === "smtp" && e.SMTP_HOST
          ? new SmtpProvider(e.EMAIL_FROM)
          : new ConsoleProvider();
  }
  return provider;
}

export function setEmailProviderForTests(p: EmailProvider | undefined) {
  provider = p;
}
