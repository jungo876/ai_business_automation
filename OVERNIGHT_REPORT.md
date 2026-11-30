# Overnight report (2026-11-30)

**Scope:** a greenfield build. The GitHub repository and local folder were empty at the start.

**Result:** a deployable multi-tenant AI business automation platform. It has:
- 242 tracked files, about 18,000 lines of source, tests, scripts and SQL;
- 10 commits, all pushed to `github.com/jungo876/ai_business_automation` (`main`);
- 187 automated tests, all passing (after round 2, below).

**Status legend:**
- ✅ implemented and tested
- 🟡 implemented, but not verified against the real external service or at production scale
- ⬜ planned

## 1. Features implemented
| Area | Status | Notes |
|---|---|---|
| Marketing site (landing, pricing from DB, contact form, legal templates, SEO, sitemap/robots) | ✅ | ISR, mobile-tested |
| Auth (register, login, logout, reset, email callback), lockout | ✅ | Supabase Auth, server-side, rate-limited |
| Multi-tenancy, roles (owner, admin, member), invitations, business switcher | ✅ | RLS-enforced |
| Leads (CRUD, search, filters, cursor pagination, assignment, tags, timeline, notes) | ✅ | |
| Pipeline Kanban, customers (GSTIN), lead → customer conversion | ✅ | |
| Analytics dashboard (trend, status, sources, pipeline value, win rate, usage) | ✅ | |
| Knowledge base: upload, validation, malware hook, background ingestion | ✅ | ClamAV integration 🟡 (not run) |
| RAG chat: hybrid retrieval, citations, guardrails, history, settings, quotas | ✅ | Verified with **real local models** (Ollama) |
| LLM providers: OpenAI-compatible ✅ (Ollama verified), Anthropic Claude 🟡 | 🟡 | Claude is implemented with the official SDK; no API key was available to test it live |
| Provider fallback, circuit breaker, extractive degraded mode | ✅ | |
| Website widget (`embed.js`), lead capture, website allow-list with signed tokens | ✅ | |
| Workflow automation (wait, email, WhatsApp, status, note), templates, delivery log | ✅ | |
| Email: SMTP ✅ (real delivery to Mailpit), Resend 🟡, console (dev) | ✅ / 🟡 | |
| WhatsApp Cloud API sending and status webhook | 🟡 | Built to Meta's documented API; dev mock is clearly labelled |
| **Round 2:** two-way WhatsApp AI bot (inbound webhook, AI replies, lead matching, dedupe) | ✅ / 🟡 | Tested end to end with signed simulated webhooks and a real local model; not yet against a live Meta number |
| **Round 2:** shared inbox with human takeover (WhatsApp and website widget) | ✅ | |
| **Round 2:** appointments with email and WhatsApp-template reminders | ✅ | WhatsApp template delivery 🟡 |
| **Round 2:** CSV import of leads, Hindi widget, landing-page product tour | ✅ | |
| Platform admin: operations dashboard, tenants, plans, enquiries, audit, job retry | ✅ | |
| Observability: JSON logs, request and correlation IDs, Prometheus metrics, alerts webhook, health and readiness | ✅ | Alert webhook not tested with a live Slack |
| Docker (web and worker), Compose, CI pipeline | ✅ / 🟡 | Images built and smoke-tested locally; CI not yet run on GitHub |
| Billing (Razorpay) | ⬜ | Plans are managed manually by the platform admin |
| CSV export of leads | ✅ | Owner/admin, audit-logged, formula-injection safe |
| Sales presentation (10 slides) | ✅ | https://claude.ai/artifact/UYFH2NM1SBgJuNig8Yz8fv (private until shared); demo script in SALES_PLAYBOOK.md |
| Streaming chat, Embedded Signup, GST invoices with Razorpay | ⬜ | See ROADMAP.md |

## 2. Architecture decisions
These are detailed in [ARCHITECTURE_DECISIONS.md](ARCHITECTURE_DECISIONS.md) (14 ADRs). The
key ones:
- A Next.js monolith plus a separate worker.
- Supabase for Auth and Storage, with **direct Postgres** access and RLS as defence in depth.
- A Postgres job queue (transactional outbox, `SKIP LOCKED`).
- A provider-neutral AI layer with fallback.
- Redis sliding-window rate limiting.
- Zero-padded 1536-dimension vectors.
- Hybrid retrieval with validated citations.
- The DB clock for scheduling.
- Cache Components off, with ISR for marketing pages.

## 3. Files created and modified
Everything is new. The main areas:
- `src/server/**`: config, DB, http, auth, services, ai, automation, jobs, notifications,
  storage, ratelimit, resilience, observability, cache.
- `src/app/**`: the marketing site, auth, onboarding, invite, dashboard (9 sections), admin
  (5), widget, and 49 API route files.
- `src/components/**`: UI primitives, chat, dashboard, marketing.
- `supabase/migrations/*` (3), `scripts/*` (4), `tests/{unit,integration,api,e2e}/*`.
- `Dockerfile`, `docker-compose.yml`, `.github/workflows/ci.yml`, and 20 documentation files.

## 4. Database changes
- `0001`: 23 tables in the private `app` schema, constraints, partial, composite, trigram, GIN
  and HNSW indexes, and triggers.
- `0002`: RLS on all tables, column-level grants, security-definer functions
  (`create_tenant`, `admin_update_tenant`, `rotate_widget_key`, `enqueue_job`,
  `consume_quota`, `accept_invitation`), seeded plans and a private storage bucket.
- `0003`: security hardening (soft-delete guard, job-type allow-list, plan-derived quotas,
  revoked sequence grants).
- `0004`: inbox and WhatsApp (conversation mode/status/assignment, message external IDs and
  delivery status, `channel_accounts`), `appointments`, widget language, new job types.

See [DATABASE_DESIGN.md](DATABASE_DESIGN.md).

## 5. Security measures
- RLS everywhere, with membership re-validation.
- Server-side auth with per-IP and per-account lockout.
- CSRF origin checks, a strict CSP and security headers, and Zod validation on every input.
- Parameterised SQL, upload validation and an AV hook.
- Prompt-injection defences, HMAC webhooks, constant-time token checks.
- Hashed IPs, redacted logs and an append-only audit log.
- An **independent security review**: 0 Critical/High; 4 Medium and 5 Low were fixed or
  accepted, with regression tests.

See [SECURITY.md](SECURITY.md).

## 6. Rate limiting
- A Redis sliding-window counter (atomic Lua script, hash-tagged keys with TTL).
- 17 policies covering auth, public endpoints, API, AI, uploads and admin, configurable through
  `RATE_LIMIT_OVERRIDES`.
- Returns 429 with `Retry-After` and `RateLimit-*` headers.
- Falls back to memory on a Redis error and emits a metric.
- Plan quotas (leads, AI messages) are enforced atomically in SQL.
- **Tested:** the algorithm (unit), two instances sharing one budget with no over-admission
  under bursts (Redis integration), and HTTP 429 plus lockout (API).

## 7. Tests executed (actual results, final run)
| Suite | Result |
|---|---|
| Unit (Vitest) | **86 / 86 passed** |
| Integration (real Postgres/RLS, Storage, Redis, SMTP, Ollama, WhatsApp inbox) | **68 / 68 passed** |
| HTTP API (against `next start`) | **24 / 24 passed** |
| E2E (Playwright, desktop and mobile) | **9 / 9 passed** |
| Load test (autocannon, local) | See PERFORMANCE.md |
| `npm audit` | 0 vulnerabilities |

Tests found **9 real bugs** during the night, all fixed. See [TESTING.md](TESTING.md).

## 8. Build status
- `npm run typecheck`: 0 errors.
- `npm run lint`: 0 problems.
- `npm run build`: success.
- Docker `web` and `worker` images: built, and the health checks pass inside containers.

## 9. Known bugs and limitations
- No known functional bugs.
- Limitations:
  - Circuit breakers are per process.
  - Widget tokens can be obtained by a non-browser client that forges the Referer (bounded by
    rate limits and quotas).
  - Dashboard test chats are visible to the whole team.
  - With the local CLI's HS256 keys, each authenticated request verifies the session with the
    Auth server (about 200 ms p50 locally). Cloud projects with asymmetric keys verify
    locally.
  - Scanned PDFs need OCR.
  - Large documents are capped at 5,000 chunks.
- Local `llama3.2` is too slow on this laptop's GPU (it doesn't fit in VRAM), so the default
  local model is `gemma3:1b`.

## 10. Missing API keys and external dependencies
| Needed for | Variable(s) | Free option |
|---|---|---|
| Production LLM | `ANTHROPIC_API_KEY` (or an OpenAI-compatible key) | Ollama locally |
| Production embeddings | `EMBEDDING_API_KEY` (OpenAI, Voyage...) | Ollama `nomic-embed-text` locally |
| Email delivery | `RESEND_API_KEY` or SMTP credentials | Mailpit locally |
| WhatsApp | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` | Mock (dev) |
| Hosting | Supabase project, Redis, a container host | Supabase free tier, Upstash free tier |
| Payments | Razorpay keys (integration not built yet) | — |

## 11. Deployment instructions
Follow [DEPLOYMENT.md](DEPLOYMENT.md):
1. Create the Supabase project (Mumbai region) and apply the migrations.
2. Fill in `.env.production`.
3. Run `docker compose build`, then `docker compose run --rm migrate`, then
   `docker compose up -d`.
4. Put TLS in front.
5. Grant yourself platform admin.

**Nothing was deployed publicly.**

## 12. Remaining tasks
See TASKS.md, "Open (next)":
- Razorpay billing
- Staging and a cloud load test
- Live verification of Claude, Resend and WhatsApp (needs a Meta test number)
- Meta Embedded Signup; WhatsApp media in the inbox
- GST quotation PDF from a lead (optional)
- Streaming chat
- A restore drill
- Legal review

## 13. Recommended next steps
1. Create a Supabase project and a staging deployment. Run the API and E2E suites against
   staging.
2. Add an Anthropic API key and verify the Claude path, including the cost estimate (set
   `LLM_PRICE_*`).
3. Integrate Razorpay subscriptions.
4. Run the 15-minute demo (SALES_PLAYBOOK.md) with 3–5 pilot businesses, using
   CLIENT_ONBOARDING.md.
5. Have the privacy and terms pages reviewed. Check the brand name trademark.

## 14. Honest production-readiness assessment
**Ready for:** a private pilot with real businesses once it is deployed to staging or
production with real provider keys.

**Done well:**
- The security-critical foundations are designed in and backed by tests: tenant isolation,
  auth, abuse protection, upload safety and AI grounding.
- Failure handling covers provider outages, crashed workers and duplicate deliveries.

**Not proven yet:**
- Behaviour at the stated scales (100 or 1,000 concurrent users, 10,000 businesses). Only a
  single-machine local benchmark was run.
- Restore procedures have not been drilled.
- Three integrations (Claude, Resend, WhatsApp) have never been called live.
- There is no billing.

Treat it as **beta / pilot-ready, not GA**, until the PRODUCTION_READINESS.md checklist is
complete.
