-- =============================================================================
-- Migration 0001: core multi-tenant schema
--
-- Design notes (see DATABASE_DESIGN.md for the full rationale):
--   * All application tables live in the private `app` schema. It is NOT listed in
--     supabase/config.jsonc `api.schemas`, so PostgREST never exposes it. The Next.js
--     server talks to Postgres directly.
--   * Every tenant-owned table carries `tenant_id` and has Row Level Security enabled.
--     Request-scoped transactions run as the `authenticated` role with the verified
--     Supabase JWT claims set via set_config(), so `auth.uid()` works inside policies.
--   * Background jobs and anonymous public endpoints run in a "service" context
--     (table owner, RLS bypassed) and MUST scope every query by tenant_id explicitly.
--     Tests in tests/integration enforce this.
--   * Status columns use text + CHECK constraints instead of enums so they can evolve
--     without enum migration pain.
-- =============================================================================

create extension if not exists vector with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Generic helpers
-- -----------------------------------------------------------------------------
create or replace function app.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Subscription plans (reference data, managed by platform admins)
-- -----------------------------------------------------------------------------
create table app.plans (
  id               text primary key check (id ~ '^[a-z0-9_-]{2,32}$'),
  name             text not null,
  description      text not null default '',
  price_inr_monthly integer not null default 0 check (price_inr_monthly >= 0),
  -- limits: { leads_per_month, documents, storage_mb, ai_messages_per_month,
  --           members, workflows, whatsapp_enabled }  (null value = unlimited)
  limits           jsonb not null default '{}'::jsonb,
  features         text[] not null default '{}',
  is_active        boolean not null default true,
  is_public        boolean not null default true,
  sort_order       integer not null default 0,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create trigger plans_touch before update on app.plans
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Tenants (one per customer business)
-- -----------------------------------------------------------------------------
create table app.tenants (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (char_length(name) between 2 and 120),
  slug           text not null check (slug ~ '^[a-z0-9](?:[a-z0-9-]{1,46}[a-z0-9])$'),
  plan_id        text not null references app.plans(id),
  status         text not null default 'trial'
                 check (status in ('trial', 'active', 'past_due', 'suspended', 'cancelled')),
  trial_ends_at  timestamptz,
  -- Public, non-secret identifier embedded in the website widget / lead form.
  widget_key     text not null,
  -- Business profile: { phone, email, website, address, city, state, timezone, industry,
  --                     allowed_origins: string[], notify_emails: string[] }
  settings       jsonb not null default '{}'::jsonb,
  created_by     uuid references auth.users(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  deleted_at     timestamptz
);
create unique index tenants_slug_uq on app.tenants (slug);
create unique index tenants_widget_key_uq on app.tenants (widget_key);
create index tenants_plan_idx on app.tenants (plan_id);
create index tenants_created_idx on app.tenants (created_at desc);
create trigger tenants_touch before update on app.tenants
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Users: profile mirror of auth.users, tenant membership and platform admins
-- -----------------------------------------------------------------------------
create table app.profiles (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  email       text not null,
  full_name   text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create trigger profiles_touch before update on app.profiles
  for each row execute function app.touch_updated_at();

create table app.tenant_members (
  tenant_id   uuid not null references app.tenants(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  role        text not null check (role in ('owner', 'admin', 'member')),
  created_at  timestamptz not null default now(),
  primary key (tenant_id, user_id)
);
create index tenant_members_user_idx on app.tenant_members (user_id);

create table app.platform_admins (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now()
);

create table app.tenant_invitations (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references app.tenants(id) on delete cascade,
  email        text not null check (char_length(email) <= 254),
  role         text not null check (role in ('admin', 'member')),
  -- sha256 of the invitation token; the raw token is only ever sent by email.
  token_hash   text not null,
  invited_by   uuid references auth.users(id) on delete set null,
  expires_at   timestamptz not null,
  accepted_at  timestamptz,
  created_at   timestamptz not null default now()
);
create unique index tenant_invitations_token_uq on app.tenant_invitations (token_hash);
create index tenant_invitations_tenant_idx on app.tenant_invitations (tenant_id, created_at desc);

-- Keep app.profiles in sync with auth.users (Supabase Auth owns the users table).
create or replace function app.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into app.profiles (user_id, email, full_name)
  values (
    new.id,
    coalesce(new.email, ''),
    left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 120)
  )
  on conflict (user_id) do update set email = excluded.email;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function app.handle_new_auth_user();

-- -----------------------------------------------------------------------------
-- Authorization helper functions used by RLS policies.
-- SECURITY DEFINER so they can read membership without recursive RLS evaluation.
-- They only ever answer questions about the *current* user (auth.uid()).
-- -----------------------------------------------------------------------------
create or replace function app.member_tenant_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.tenant_id from app.tenant_members m where m.user_id = auth.uid()
$$;

create or replace function app.admin_tenant_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.tenant_id from app.tenant_members m
  where m.user_id = auth.uid() and m.role in ('owner', 'admin')
$$;

create or replace function app.owner_tenant_ids()
returns setof uuid
language sql stable security definer
set search_path = ''
as $$
  select m.tenant_id from app.tenant_members m
  where m.user_id = auth.uid() and m.role = 'owner'
$$;

create or replace function app.is_platform_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from app.platform_admins p where p.user_id = auth.uid())
$$;

-- -----------------------------------------------------------------------------
-- CRM: leads, customers, activity timeline
-- -----------------------------------------------------------------------------
create table app.leads (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references app.tenants(id) on delete cascade,
  name             text not null check (char_length(name) between 1 and 120),
  email            text check (email is null or char_length(email) <= 254),
  phone            text check (phone is null or char_length(phone) <= 32),
  company          text check (company is null or char_length(company) <= 160),
  message          text check (message is null or char_length(message) <= 5000),
  source           text not null default 'manual'
                   check (source in ('website_form', 'chatbot', 'manual', 'import', 'whatsapp', 'api')),
  status           text not null default 'new'
                   check (status in ('new', 'contacted', 'qualified', 'proposal', 'won', 'lost')),
  deal_value       numeric(14, 2) check (deal_value is null or deal_value >= 0),
  tags             text[] not null default '{}',
  assigned_to      uuid references auth.users(id) on delete set null,
  consent_marketing boolean not null default false,
  custom_fields    jsonb not null default '{}'::jsonb,
  utm              jsonb not null default '{}'::jsonb,
  customer_id      uuid,
  last_activity_at timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  deleted_at       timestamptz
);
-- Cursor pagination (newest first) for the main lead list.
create index leads_tenant_created_idx on app.leads (tenant_id, created_at desc, id desc)
  where deleted_at is null;
-- Pipeline board & status filters.
create index leads_tenant_status_idx on app.leads (tenant_id, status, last_activity_at desc)
  where deleted_at is null;
create index leads_tenant_source_idx on app.leads (tenant_id, source) where deleted_at is null;
create index leads_tenant_assignee_idx on app.leads (tenant_id, assigned_to) where deleted_at is null;
-- Duplicate detection on public submissions.
create index leads_tenant_email_idx on app.leads (tenant_id, lower(email)) where deleted_at is null and email is not null;
create index leads_tenant_phone_idx on app.leads (tenant_id, phone) where deleted_at is null and phone is not null;
-- Substring search (ILIKE '%term%') across name/email/phone/company.
create index leads_search_trgm_idx on app.leads using gin (
  (coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(company, ''))
  extensions.gin_trgm_ops
) where deleted_at is null;
create trigger leads_touch before update on app.leads
  for each row execute function app.touch_updated_at();

create table app.customers (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants(id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 120),
  email         text check (email is null or char_length(email) <= 254),
  phone         text check (phone is null or char_length(phone) <= 32),
  company       text check (company is null or char_length(company) <= 160),
  address       text check (address is null or char_length(address) <= 500),
  gstin         text check (gstin is null or gstin ~ '^[0-9A-Z]{15}$'),
  notes         text check (notes is null or char_length(notes) <= 5000),
  tags          text[] not null default '{}',
  lifetime_value numeric(14, 2) not null default 0 check (lifetime_value >= 0),
  lead_id       uuid references app.leads(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);
create index customers_tenant_created_idx on app.customers (tenant_id, created_at desc, id desc)
  where deleted_at is null;
create index customers_search_trgm_idx on app.customers using gin (
  (coalesce(name, '') || ' ' || coalesce(email, '') || ' ' || coalesce(phone, '') || ' ' || coalesce(company, ''))
  extensions.gin_trgm_ops
) where deleted_at is null;
create trigger customers_touch before update on app.customers
  for each row execute function app.touch_updated_at();

alter table app.leads
  add constraint leads_customer_fk foreign key (customer_id) references app.customers(id) on delete set null;

create table app.activities (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants(id) on delete cascade,
  lead_id       uuid references app.leads(id) on delete cascade,
  customer_id   uuid references app.customers(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  type          text not null check (type in (
                  'created', 'note', 'status_change', 'assigned', 'email_sent', 'email_failed',
                  'whatsapp_sent', 'whatsapp_failed', 'call', 'meeting', 'workflow', 'chat',
                  'converted', 'updated', 'duplicate_submission')),
  body          text not null default '' check (char_length(body) <= 5000),
  metadata      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index activities_lead_idx on app.activities (tenant_id, lead_id, created_at desc);
create index activities_customer_idx on app.activities (tenant_id, customer_id, created_at desc)
  where customer_id is not null;
create index activities_tenant_created_idx on app.activities (tenant_id, created_at desc);

create or replace function app.bump_lead_activity()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.lead_id is not null then
    update app.leads set last_activity_at = new.created_at
    where id = new.lead_id and tenant_id = new.tenant_id;
  end if;
  return new;
end;
$$;
create trigger activities_bump_lead after insert on app.activities
  for each row execute function app.bump_lead_activity();

-- -----------------------------------------------------------------------------
-- Knowledge base & RAG
-- -----------------------------------------------------------------------------
create table app.documents (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants(id) on delete cascade,
  title         text not null check (char_length(title) between 1 and 200),
  filename      text not null check (char_length(filename) between 1 and 255),
  mime_type     text not null,
  size_bytes    integer not null check (size_bytes > 0),
  sha256        text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  storage_path  text not null,
  status        text not null default 'pending'
                check (status in ('pending', 'processing', 'ready', 'failed')),
  error         text,
  chunk_count   integer not null default 0,
  token_count   integer not null default 0,
  embedding_model text,
  uploaded_by   uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);
create index documents_tenant_created_idx on app.documents (tenant_id, created_at desc)
  where deleted_at is null;
-- Prevent duplicate uploads of the same file within a tenant.
create unique index documents_tenant_sha_uq on app.documents (tenant_id, sha256) where deleted_at is null;
create trigger documents_touch before update on app.documents
  for each row execute function app.touch_updated_at();

-- Embeddings are stored at a fixed width of 1536. Providers with smaller native
-- dimensions are zero-padded (cosine similarity is unchanged by zero padding).
-- `embedding_model` records which model produced the vector; retrieval only compares
-- vectors produced by the currently configured model. See ADR-007.
create table app.document_chunks (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references app.tenants(id) on delete cascade,
  document_id     uuid not null references app.documents(id) on delete cascade,
  chunk_index     integer not null,
  content         text not null,
  token_count     integer not null default 0,
  embedding       extensions.vector(1536),
  embedding_model text,
  metadata        jsonb not null default '{}'::jsonb,
  fts             tsvector generated always as (to_tsvector('english', content)) stored,
  created_at      timestamptz not null default now(),
  unique (document_id, chunk_index)
);
create index document_chunks_tenant_doc_idx on app.document_chunks (tenant_id, document_id);
create index document_chunks_fts_idx on app.document_chunks using gin (fts);
create index document_chunks_embedding_hnsw_idx on app.document_chunks
  using hnsw (embedding extensions.vector_cosine_ops) with (m = 16, ef_construction = 64);

create table app.ai_settings (
  tenant_id          uuid primary key references app.tenants(id) on delete cascade,
  assistant_name     text not null default 'Assistant' check (char_length(assistant_name) between 1 and 60),
  welcome_message    text not null default 'Hi! How can I help you today?' check (char_length(welcome_message) <= 500),
  -- Tenant-authored instructions. Appended to (never replacing) the platform guardrail prompt.
  system_instructions text not null default '' check (char_length(system_instructions) <= 4000),
  -- What to do when the knowledge base has nothing relevant.
  fallback_behavior  text not null default 'handoff' check (fallback_behavior in ('handoff', 'general')),
  temperature        numeric(3, 2) not null default 0.2 check (temperature between 0 and 1),
  max_answer_tokens  integer not null default 600 check (max_answer_tokens between 64 and 2000),
  retrieval_top_k    integer not null default 5 check (retrieval_top_k between 1 and 12),
  min_similarity     numeric(4, 3) not null default 0.30 check (min_similarity between 0 and 1),
  lead_capture_enabled boolean not null default true,
  widget_enabled     boolean not null default true,
  widget_color       text not null default '#4f46e5' check (widget_color ~ '^#[0-9a-fA-F]{6}$'),
  updated_by         uuid references auth.users(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
create trigger ai_settings_touch before update on app.ai_settings
  for each row execute function app.touch_updated_at();

create table app.conversations (
  id              uuid primary key default gen_random_uuid(),
  tenant_id       uuid not null references app.tenants(id) on delete cascade,
  channel         text not null check (channel in ('widget', 'dashboard', 'whatsapp')),
  -- Anonymous visitor id for widget users (random, client generated, not PII).
  visitor_id      text check (visitor_id is null or char_length(visitor_id) <= 64),
  user_id         uuid references auth.users(id) on delete set null,
  lead_id         uuid references app.leads(id) on delete set null,
  title           text not null default '' check (char_length(title) <= 200),
  message_count   integer not null default 0,
  created_at      timestamptz not null default now(),
  last_message_at timestamptz not null default now()
);
create index conversations_tenant_recent_idx on app.conversations (tenant_id, last_message_at desc);
create index conversations_visitor_idx on app.conversations (tenant_id, visitor_id) where visitor_id is not null;

create table app.messages (
  id                uuid primary key default gen_random_uuid(),
  tenant_id         uuid not null references app.tenants(id) on delete cascade,
  conversation_id   uuid not null references app.conversations(id) on delete cascade,
  role              text not null check (role in ('user', 'assistant')),
  content           text not null check (char_length(content) <= 20000),
  -- [{ index, documentId, chunkId, title, snippet, score }]
  sources           jsonb not null default '[]'::jsonb,
  provider          text,
  model             text,
  prompt_tokens     integer not null default 0,
  completion_tokens integer not null default 0,
  latency_ms        integer,
  -- ok | degraded (served from extractive fallback) | refused | error | no_context
  outcome           text not null default 'ok'
                    check (outcome in ('ok', 'degraded', 'refused', 'error', 'no_context')),
  created_at        timestamptz not null default now()
);
create index messages_conversation_idx on app.messages (conversation_id, created_at);
create index messages_tenant_created_idx on app.messages (tenant_id, created_at desc);

-- Detailed per-call AI usage (cost monitoring). Never stores prompt/response text.
create table app.ai_usage (
  id                bigint generated always as identity primary key,
  tenant_id         uuid not null references app.tenants(id) on delete cascade,
  user_id           uuid references auth.users(id) on delete set null,
  kind              text not null check (kind in ('chat', 'embedding')),
  provider          text not null,
  model             text not null,
  prompt_tokens     integer not null default 0,
  completion_tokens integer not null default 0,
  cost_usd          numeric(12, 6) not null default 0,
  latency_ms        integer not null default 0,
  success           boolean not null,
  error_code        text,
  created_at        timestamptz not null default now()
);
create index ai_usage_tenant_created_idx on app.ai_usage (tenant_id, created_at desc);
create index ai_usage_created_idx on app.ai_usage (created_at desc);

-- Monthly quota counters (hot path for quota enforcement).
create table app.usage_counters (
  tenant_id  uuid not null references app.tenants(id) on delete cascade,
  period     text not null check (period ~ '^[0-9]{4}-[0-9]{2}$'),
  metric     text not null check (metric in ('ai_messages', 'leads', 'embedding_tokens', 'emails', 'whatsapp')),
  value      bigint not null default 0,
  updated_at timestamptz not null default now(),
  primary key (tenant_id, period, metric)
);

-- -----------------------------------------------------------------------------
-- Automation: workflows, runs and outbound messages
-- -----------------------------------------------------------------------------
create table app.workflows (
  id           uuid primary key default gen_random_uuid(),
  tenant_id    uuid not null references app.tenants(id) on delete cascade,
  name         text not null check (char_length(name) between 1 and 120),
  description  text not null default '' check (char_length(description) <= 1000),
  trigger      text not null check (trigger in ('lead.created', 'lead.status_changed')),
  -- { sources?: string[], statuses?: string[], toStatus?: string }
  conditions   jsonb not null default '{}'::jsonb,
  -- [{ type: 'wait'|'send_email'|'send_whatsapp'|'update_status'|'add_note'|'notify_team', ... }]
  steps        jsonb not null default '[]'::jsonb check (jsonb_typeof(steps) = 'array'),
  is_active    boolean not null default true,
  created_by   uuid references auth.users(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  deleted_at   timestamptz
);
create index workflows_tenant_trigger_idx on app.workflows (tenant_id, trigger)
  where deleted_at is null and is_active;
create trigger workflows_touch before update on app.workflows
  for each row execute function app.touch_updated_at();

create table app.workflow_runs (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants(id) on delete cascade,
  workflow_id   uuid not null references app.workflows(id) on delete cascade,
  lead_id       uuid references app.leads(id) on delete cascade,
  status        text not null default 'running'
                check (status in ('running', 'waiting', 'completed', 'failed', 'cancelled')),
  current_step  integer not null default 0,
  -- Snapshot of steps at start time so edits don't affect in-flight runs.
  steps         jsonb not null,
  error         text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  completed_at  timestamptz,
  -- One run per workflow per triggering event.
  trigger_event_id text not null,
  unique (workflow_id, trigger_event_id)
);
create index workflow_runs_tenant_idx on app.workflow_runs (tenant_id, created_at desc);
create index workflow_runs_lead_idx on app.workflow_runs (lead_id);
create trigger workflow_runs_touch before update on app.workflow_runs
  for each row execute function app.touch_updated_at();

create table app.outbound_messages (
  id                  uuid primary key default gen_random_uuid(),
  tenant_id           uuid not null references app.tenants(id) on delete cascade,
  channel             text not null check (channel in ('email', 'whatsapp')),
  to_address          text not null check (char_length(to_address) <= 254),
  subject             text check (subject is null or char_length(subject) <= 300),
  body                text not null check (char_length(body) <= 20000),
  template_name       text,
  template_params     jsonb not null default '[]'::jsonb,
  status              text not null default 'queued'
                      check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  provider            text,
  provider_message_id text,
  error               text,
  attempts            integer not null default 0,
  lead_id             uuid references app.leads(id) on delete set null,
  workflow_run_id     uuid references app.workflow_runs(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  sent_at             timestamptz
);
create index outbound_messages_tenant_idx on app.outbound_messages (tenant_id, created_at desc);
create index outbound_messages_provider_id_idx on app.outbound_messages (provider_message_id)
  where provider_message_id is not null;
create trigger outbound_messages_touch before update on app.outbound_messages
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Background job queue (Postgres-backed; claimed with FOR UPDATE SKIP LOCKED). ADR-004.
-- -----------------------------------------------------------------------------
create table app.jobs (
  id              bigint generated always as identity primary key,
  tenant_id       uuid references app.tenants(id) on delete cascade,
  type            text not null check (char_length(type) <= 64),
  payload         jsonb not null default '{}'::jsonb,
  status          text not null default 'queued'
                  check (status in ('queued', 'running', 'succeeded', 'failed', 'dead', 'cancelled')),
  priority        integer not null default 100,
  run_at          timestamptz not null default now(),
  attempts        integer not null default 0,
  max_attempts    integer not null default 5 check (max_attempts between 1 and 25),
  locked_at       timestamptz,
  locked_by       text,
  last_error      text,
  idempotency_key text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  completed_at    timestamptz
);
create index jobs_ready_idx on app.jobs (priority, run_at) where status = 'queued';
create index jobs_running_idx on app.jobs (locked_at) where status = 'running';
create index jobs_status_created_idx on app.jobs (status, created_at desc);
create unique index jobs_idempotency_uq on app.jobs (idempotency_key) where idempotency_key is not null;
create trigger jobs_touch before update on app.jobs
  for each row execute function app.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Audit log (append-only for application roles)
-- -----------------------------------------------------------------------------
create table app.audit_logs (
  id            bigint generated always as identity primary key,
  tenant_id     uuid references app.tenants(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  actor_type    text not null check (actor_type in ('user', 'system', 'public', 'platform_admin')),
  action        text not null check (char_length(action) <= 80),
  entity_type   text,
  entity_id     text,
  ip_hash       text,
  request_id    text,
  metadata      jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index audit_logs_tenant_created_idx on app.audit_logs (tenant_id, created_at desc);
create index audit_logs_created_idx on app.audit_logs (created_at desc);
create index audit_logs_action_idx on app.audit_logs (action, created_at desc);

-- -----------------------------------------------------------------------------
-- Idempotency keys for important POST operations (ADR-009)
-- -----------------------------------------------------------------------------
create table app.idempotency_keys (
  scope          text not null,
  key            text not null check (char_length(key) between 8 and 128),
  request_hash   text not null,
  response_status integer,
  response_body  jsonb,
  created_at     timestamptz not null default now(),
  expires_at     timestamptz not null default now() + interval '24 hours',
  primary key (scope, key)
);
create index idempotency_keys_expires_idx on app.idempotency_keys (expires_at);

-- -----------------------------------------------------------------------------
-- Marketing-site enquiries (platform level, readable by platform admins only)
-- -----------------------------------------------------------------------------
create table app.enquiries (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 120),
  email       text not null check (char_length(email) <= 254),
  phone       text check (phone is null or char_length(phone) <= 32),
  company     text check (company is null or char_length(company) <= 160),
  message     text not null check (char_length(message) between 1 and 5000),
  plan_interest text,
  status      text not null default 'new' check (status in ('new', 'contacted', 'closed')),
  ip_hash     text,
  created_at  timestamptz not null default now()
);
create index enquiries_created_idx on app.enquiries (created_at desc);
