/**
 * Simulate a customer WhatsApp message for demos and local testing, through the REAL
 * webhook endpoint (HMAC-signed exactly like Meta signs it).
 *
 *   npm run wa:simulate -- "Do you open on Sunday?"
 *   npm run wa:simulate -- "Mujhe appointment chahiye" 919812345678 "Neha Gupta"
 *
 * Requires WHATSAPP_APP_SECRET in .env.local and a business with a connected WhatsApp
 * number (the demo seed connects 100000000000001 to "Demo Dental Clinic").
 * With WHATSAPP_PROVIDER=mock the AI's reply is stored in the Inbox but not delivered.
 */
import { createHmac, randomUUID } from "node:crypto";

async function main() {
  const [text = "Hi, what are your timings?", from = "919800000001", name = "Demo Customer"] = process.argv.slice(2);
  const secret = process.env.WHATSAPP_APP_SECRET;
  if (!secret) throw new Error("Set WHATSAPP_APP_SECRET in .env.local");
  const base = process.env.APP_URL ?? "http://localhost:3000";
  const phoneNumberId = process.env.DEMO_WHATSAPP_PHONE_NUMBER_ID ?? "100000000000001";
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: "demo", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp",
      metadata: { display_phone_number: "919000000000", phone_number_id: phoneNumberId },
      contacts: [{ wa_id: from, profile: { name } }],
      messages: [{ id: `wamid.sim.${randomUUID()}`, from, timestamp: String(Math.floor(Date.now() / 1000)), type: "text", text: { body: text } }],
    } }] }],
  });
  const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
  const res = await fetch(`${base}/api/v1/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": sig },
    body,
  });
  console.log(`webhook -> ${res.status}. Open ${base}/dashboard/inbox to see the conversation (the AI reply arrives in a few seconds when the worker is running).`);
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exitCode = 1;
});
