# Tasks

Status legend: `[x]` done and verified · `[~]` partial or unverified externally · `[ ]` open

## M0: Research and architecture
- [x] Inspect the repo (the GitHub repo was empty, so this was a greenfield build)
- [x] Stack selection, ADRs, architecture with diagrams, assumptions

## M1: Foundation
- [x] Next.js 16 + TypeScript + Tailwind 4 scaffold; env validation
- [x] Postgres schema, RLS, security-definer functions (migrations 0001–0003)
- [x] DB client with RLS-scoped transactions; structured logging; metrics; alerts
- [x] Rate limiter (Redis Lua + memory fallback); retry, circuit breaker; job queue; audit; idempotency

## M2: Auth and tenancy
- [x] Login, register, logout, password reset, email callback (server-side, rate-limited)
- [x] Onboarding, business switcher, roles, invitations (email), member management
- [x] Platform admin role (CLI grant only)

## M3: CRM
- [x] Leads CRUD, cursor pagination, search, filters, assignment, tags, timeline, notes
- [x] Pipeline board (drag-and-drop with optimistic update), customers, conversion
- [x] Analytics overview and charts

## M4: AI / RAG
- [x] Upload validation (magic bytes, active content, ClamAV hook), storage, background ingestion
- [x] Chunking, embeddings (OpenAI-compatible / Ollama / local-hash), pgvector HNSW
- [x] Hybrid retrieval with RRF; prompt guardrails; citation validation
- [x] Provider fallback, circuit breaker, extractive degradation; quotas; usage and cost
- [x] Dashboard assistant and conversation history; AI settings
- [~] Anthropic provider: implemented with the official SDK but not called live (no key)

## M5: Automation and notifications
- [x] Workflow engine (wait, email, WhatsApp, status, note); exactly-once steps; templates UI
- [x] Email via SMTP (verified with Mailpit), Resend, console
- [~] Resend and WhatsApp Cloud API: implemented to the documented APIs, not verified live
- [x] WhatsApp status webhook with HMAC verification

## M6: Public site and widget
- [x] Landing, pricing (DB-driven, ISR), contact form, legal templates, SEO, sitemap
- [x] Embeddable widget (`embed.js` + iframe), lead capture, website allow-list with signed tokens
- [x] BYO HTML form endpoint with CORS

## M7: Admin panel and ops
- [x] Operations dashboard, tenants, plans, enquiries, audit
- [x] Health and readiness, Prometheus metrics, worker health server, graceful shutdown

## M8: Quality
- [x] 86 unit, 68 integration, 24 API, 9 E2E tests; all passing
- [x] Independent security review, with all findings addressed
- [x] Load test (local) and optimisation (ISR landing page, 4.2× faster)
- [x] Docker images built and smoke-tested; Compose; GitHub Actions CI
- [x] Demo seed, admin grant, migration and load-test scripts

## M10: WhatsApp, inbox and appointments (round 2)
- [x] Inbound WhatsApp webhook, number-to-business mapping, dedupe, lead matching by phone
- [x] AI replies on WhatsApp (24-hour window, quota-exhausted message, team alert email)
- [x] Shared inbox: filters, assignment, take over / hand back, close, unread badge
- [x] Human replies in the website widget (live polling)
- [x] Appointments with reminders (email, WhatsApp template)
- [x] CSV import of leads; Hindi widget; landing product tour
- [~] Meta WhatsApp Cloud API: inbound/outbound built to the documented API, verified only with
      signed simulated webhooks and the mock sender

## M9: Docs
- [x] README, ARCHITECTURE, ADRs, SECURITY, DATABASE_DESIGN, SYSTEM_DESIGN, DEPLOYMENT, ENVIRONMENT,
      DISASTER_RECOVERY, PERFORMANCE, SCALING_STRATEGY, OPERATIONS, TESTING, ASSUMPTIONS, ROADMAP,
      CLIENT_ONBOARDING, SALES_PLAYBOOK, PRODUCTION_READINESS, OVERNIGHT_REPORT

## Open (next)
- [x] CSV export of leads (formula-injection safe, audited)
- [x] CSV import of leads
- [ ] Razorpay billing with GST invoices
- [ ] Meta Embedded Signup; WhatsApp media in the inbox
- [ ] GST quotation PDF from a lead
- [ ] Staging deployment and cloud load test
- [ ] Live verification of Anthropic, Resend and WhatsApp
- [ ] Streaming chat (SSE)
- [ ] Restore drill
- [ ] Legal review of the policy pages

## Resume here
If a new session picks this up:
1. Read PROGRESS.md (the latest entries are at the bottom).
2. Start the stack (`npm run db:start`, `docker start aiba-redis`, and Ollama if wanted).
3. Run `npm run check && npm run test:integration` to confirm green.
4. Continue with the "Open (next)" items in priority order.
