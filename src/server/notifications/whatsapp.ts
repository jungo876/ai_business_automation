import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../config/env";
import { logger } from "../observability/logger";
import { UpstreamError, isTransientStatus } from "../resilience";
import type { SendResult } from "./email";

/**
 * WhatsApp Business messaging via the Meta WhatsApp Cloud API.
 *
 * Business-initiated messages (follow-ups) MUST use pre-approved message templates;
 * free-form text is only allowed within 24h of the customer's last message. Our
 * workflow step therefore sends templates. Status updates and inbound messages arrive
 * at /api/v1/webhooks/whatsapp (signature-verified with the app secret).
 *
 * STATUS: implemented against Meta's documented API; NOT verified end-to-end because
 * no Meta Business credentials were available during development. The `mock` provider
 * is for local development only and never delivers anything.
 */
export interface WhatsAppTemplateMessage {
  to: string; // E.164, e.g. +919876543210
  templateName: string;
  languageCode: string;
  bodyParams: string[];
  idempotencyKey: string;
}

export interface WhatsAppTextMessage {
  to: string; // E.164 or WhatsApp id (digits)
  body: string;
  /** Business phone number id to send from (per-tenant number); defaults to the platform number. */
  fromPhoneNumberId?: string;
}

export interface WhatsAppProvider {
  readonly name: string;
  sendTemplate(msg: WhatsAppTemplateMessage): Promise<SendResult>;
  /** Free-form text: only allowed within 24h of the customer's last message (Meta policy). */
  sendText(msg: WhatsAppTextMessage): Promise<SendResult>;
}

/** Meta's customer-service window: free-form replies allowed for 24h after the last customer message. */
export function withinServiceWindow(lastCustomerMessageAt: Date | null, now = Date.now()): boolean {
  return !!lastCustomerMessageAt && now - lastCustomerMessageAt.getTime() < 24 * 60 * 60 * 1000;
}

class MetaCloudProvider implements WhatsAppProvider {
  readonly name = "meta";
  constructor(
    private readonly token: string,
    private readonly phoneNumberId: string,
    private readonly version: string,
  ) {}

  async sendText(msg: WhatsAppTextMessage): Promise<SendResult> {
    return this.post(msg.fromPhoneNumberId ?? this.phoneNumberId, {
      messaging_product: "whatsapp",
      to: msg.to.replace(/^\+/, ""),
      type: "text",
      text: { body: msg.body.slice(0, 4096), preview_url: false },
    });
  }

  async sendTemplate(msg: WhatsAppTemplateMessage): Promise<SendResult> {
    const body = {
      messaging_product: "whatsapp",
      to: msg.to.replace(/^\+/, ""),
      type: "template",
      template: {
        name: msg.templateName,
        language: { code: msg.languageCode },
        components: msg.bodyParams.length
          ? [{ type: "body", parameters: msg.bodyParams.map((text) => ({ type: "text", text: text.slice(0, 1000) })) }]
          : [],
      },
    };
    return this.post(this.phoneNumberId, body);
  }

  private async post(phoneNumberId: string, body: unknown): Promise<SendResult> {
    const url = `https://graph.facebook.com/${this.version}/${encodeURIComponent(phoneNumberId)}/messages`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: { authorization: `Bearer ${this.token}`, "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (err) {
      throw new UpstreamError(`WhatsApp network error: ${(err as Error).message}`, undefined, true);
    }
    const json = (await res.json().catch(() => ({}))) as {
      messages?: Array<{ id?: string }>;
      error?: { message?: string; code?: number };
    };
    if (!res.ok) {
      throw new UpstreamError(
        `WhatsApp ${res.status}: ${json.error?.message?.slice(0, 200) ?? "error"}`,
        res.status,
        isTransientStatus(res.status),
      );
    }
    return { providerMessageId: json.messages?.[0]?.id ?? "unknown", delivered: true };
  }
}

/** DEVELOPMENT ONLY. Records the attempt, delivers nothing. Rejected in production by env validation. */
class MockProvider implements WhatsAppProvider {
  readonly name = "mock";
  async sendText(msg: WhatsAppTextMessage): Promise<SendResult> {
    logger.info({ chars: msg.body.length }, "whatsapp_mock_text_not_delivered");
    return { providerMessageId: `mock-text-${Date.now()}`, delivered: false };
  }
  async sendTemplate(msg: WhatsAppTemplateMessage): Promise<SendResult> {
    logger.info({ template: msg.templateName, params: msg.bodyParams.length }, "whatsapp_mock_provider_not_delivered");
    return { providerMessageId: `mock-${msg.idempotencyKey}`, delivered: false };
  }
}

let provider: WhatsAppProvider | null | undefined;

export function setWhatsAppProviderForTests(p: WhatsAppProvider | null | undefined) {
  provider = p;
}

export function whatsAppProvider(): WhatsAppProvider | null {
  if (provider === undefined) {
    const e = env();
    if (e.WHATSAPP_PROVIDER === "meta" && e.WHATSAPP_ACCESS_TOKEN && e.WHATSAPP_PHONE_NUMBER_ID) {
      provider = new MetaCloudProvider(e.WHATSAPP_ACCESS_TOKEN, e.WHATSAPP_PHONE_NUMBER_ID, e.WHATSAPP_API_VERSION);
    } else if (e.WHATSAPP_PROVIDER === "mock") {
      provider = new MockProvider();
    } else {
      provider = null;
    }
  }
  return provider;
}

/** Verify Meta's X-Hub-Signature-256 header (HMAC-SHA256 of the raw body with the app secret). */
export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const given = header.slice("sha256=".length);
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given, "hex"), Buffer.from(expected, "hex"));
}
