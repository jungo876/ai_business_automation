# Roadmap

## Done (v0.1, overnight build, 2026-11-30)
- Multi-tenant core with RLS, auth flows, roles, invitations and the business switcher.
- CRM: leads, pipeline, customers, timeline and analytics.
- RAG assistant: ingestion pipeline, hybrid retrieval, citations, fallbacks, quotas, website
  widget and lead capture.
- Automation engine: email, WhatsApp templates, waits, status changes and notes. Delivery log.
- Platform admin: operations dashboard, tenants, plans, enquiries and audit.
- Rate limiting, idempotency, observability, Docker, CI, and full test suites.

## Next (before the first paying customer)
1. **Razorpay subscriptions:** plans, mandates and webhooks. Map `past_due` to dunning, and
   produce GST invoices.
2. **Staging environment** on Supabase (ap-south-1), with real providers and a load test at
   100–1,000 users.
3. **Streaming chat responses** (SSE) for faster perceived replies.
4. **Real-provider verification:** Anthropic, Resend and the Meta WhatsApp Cloud API with a
   test number.
5. **CSV import and export** of leads and customers.
6. **Legal review** of the privacy and terms pages, a DPA template and a grievance officer.

## Soon
- Per-tenant WhatsApp numbers (Embedded Signup) and an inbound WhatsApp chatbot routed to
  tenant conversations.
- Shared team inbox: human takeover of widget conversations, with notifications.
- Appointment booking (Google Calendar) as a workflow step.
- OCR for scanned PDFs and images. Website crawling as a knowledge source.
- A semantic answer cache for frequent questions (cost reduction).
- Hindi and regional-language UI (i18n).
- Tenant API keys and outgoing webhooks (Zapier, Make, n8n).

## Later
- A dedicated vector store or partitioning beyond about 10M chunks (see SCALING_STRATEGY.md).
- A white-label reseller tier (agencies managing many businesses).
- SSO (Google Workspace) and 2FA enforcement for admins.
- SOC 2 / ISO 27001 readiness.
