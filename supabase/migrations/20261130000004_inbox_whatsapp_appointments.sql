-- =============================================================================
-- Migration 0004: shared inbox (human takeover), two-way WhatsApp, appointments,
-- widget language.
-- =============================================================================

-- ---- Messages: human agents + external (WhatsApp) ids --------------------------
alter table app.messages drop constraint if exists messages_role_check;
alter table app.messages add constraint messages_role_check check (role in ('user', 'assistant', 'agent'));
alter table app.messages drop constraint if exists messages_outcome_check;
alter table app.messages add constraint messages_outcome_check
  check (outcome in ('ok', 'degraded', 'refused', 'error', 'no_context', 'human'));
alter table app.messages
  add column if not exists external_id text,
  add column if not exists author_user_id uuid references auth.users(id) on delete set null,
  add column if not exists delivery_status text check (delivery_status is null or delivery_status in ('queued', 'sent', 'failed', 'skipped'));
create unique index if not exists messages_external_uq on app.messages (tenant_id, external_id) where external_id is not null;

-- ---- Conversations: inbox state ------------------------------------------------
alter table app.conversations
  add column if not exists mode text not null default 'bot' check (mode in ('bot', 'human')),
  add column if not exists status text not null default 'open' check (status in ('open', 'closed')),
  add column if not exists assigned_to uuid references auth.users(id) on delete set null,
  add column if not exists contact_name text check (contact_name is null or char_length(contact_name) <= 120),
  add column if not exists contact_phone text check (contact_phone is null or char_length(contact_phone) <= 32),
  add column if not exists needs_attention boolean not null default false,
  add column if not exists unread_count integer not null default 0,
  add column if not exists last_customer_message_at timestamptz;
create index if not exists conversations_inbox_idx on app.conversations (tenant_id, status, last_message_at desc);
create unique index if not exists conversations_whatsapp_contact_uq on app.conversations (tenant_id, visitor_id)
  where channel = 'whatsapp' and status = 'open';

-- ---- Channel accounts: which WhatsApp number belongs to which business ------------
create table if not exists app.channel_accounts (
  id            uuid primary key default gen_random_uuid(),
  tenant_id     uuid not null references app.tenants(id) on delete cascade,
  channel       text not null check (channel in ('whatsapp')),
  external_id   text not null check (external_id ~ '^[0-9]{5,30}$'),
  display_phone text check (display_phone is null or char_length(display_phone) <= 32),
  bot_enabled   boolean not null default true,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create unique index if not exists channel_accounts_external_uq on app.channel_accounts (channel, external_id);
create index if not exists channel_accounts_tenant_idx on app.channel_accounts (tenant_id);
drop trigger if exists channel_accounts_touch on app.channel_accounts;
create trigger channel_accounts_touch before update on app.channel_accounts
  for each row execute function app.touch_updated_at();
alter table app.channel_accounts enable row level security;
grant select, insert, update, delete on app.channel_accounts to authenticated;
create policy channel_accounts_select on app.channel_accounts for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy channel_accounts_insert on app.channel_accounts for insert to authenticated
  with check (tenant_id in (select app.admin_tenant_ids()));
create policy channel_accounts_update on app.channel_accounts for update to authenticated
  using (tenant_id in (select app.admin_tenant_ids())) with check (tenant_id in (select app.admin_tenant_ids()));
create policy channel_accounts_delete on app.channel_accounts for delete to authenticated
  using (tenant_id in (select app.admin_tenant_ids()));

-- ---- Appointments -------------------------------------------------------------------
create table if not exists app.appointments (
  id               uuid primary key default gen_random_uuid(),
  tenant_id        uuid not null references app.tenants(id) on delete cascade,
  lead_id          uuid references app.leads(id) on delete set null,
  title            text not null check (char_length(title) between 1 and 160),
  customer_name    text not null check (char_length(customer_name) between 1 and 120),
  customer_phone   text check (customer_phone is null or char_length(customer_phone) <= 32),
  customer_email   text check (customer_email is null or char_length(customer_email) <= 254),
  starts_at        timestamptz not null,
  duration_minutes integer not null default 30 check (duration_minutes between 5 and 600),
  status           text not null default 'scheduled' check (status in ('scheduled', 'completed', 'cancelled', 'no_show')),
  notes            text check (notes is null or char_length(notes) <= 2000),
  assigned_to      uuid references auth.users(id) on delete set null,
  reminder_sent_at timestamptz,
  created_by       uuid references auth.users(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists appointments_tenant_start_idx on app.appointments (tenant_id, starts_at);
create index if not exists appointments_lead_idx on app.appointments (lead_id) where lead_id is not null;
drop trigger if exists appointments_touch on app.appointments;
create trigger appointments_touch before update on app.appointments
  for each row execute function app.touch_updated_at();
alter table app.appointments enable row level security;
grant select, insert, update, delete on app.appointments to authenticated;
create policy appointments_select on app.appointments for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy appointments_insert on app.appointments for insert to authenticated
  with check (tenant_id in (select app.member_tenant_ids()));
create policy appointments_update on app.appointments for update to authenticated
  using (tenant_id in (select app.member_tenant_ids())) with check (tenant_id in (select app.member_tenant_ids()));
create policy appointments_delete on app.appointments for delete to authenticated
  using (tenant_id in (select app.admin_tenant_ids()));

alter table app.activities drop constraint if exists activities_type_check;
alter table app.activities add constraint activities_type_check check (type in (
  'created', 'note', 'status_change', 'assigned', 'email_sent', 'email_failed',
  'whatsapp_sent', 'whatsapp_failed', 'call', 'meeting', 'workflow', 'chat',
  'converted', 'updated', 'duplicate_submission', 'appointment', 'imported', 'whatsapp_received'));

alter table app.leads drop constraint if exists leads_source_check;
alter table app.leads add constraint leads_source_check
  check (source in ('website_form', 'chatbot', 'manual', 'import', 'whatsapp', 'api'));

-- ---- Widget language -----------------------------------------------------------------
alter table app.ai_settings add column if not exists widget_language text not null default 'en'
  check (widget_language in ('en', 'hi'));

-- ---- Job types users may enqueue (extends migration 0003) --------------------------------
create or replace function app.enqueue_job(
  p_tenant uuid, p_type text, p_payload jsonb, p_run_at timestamptz default now(),
  p_idempotency_key text default null, p_max_attempts integer default 5, p_priority integer default 100
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
begin
  if p_type !~ '^[a-z_]+\.[a-z_]+$' then
    raise exception 'Invalid job type' using errcode = '22023';
  end if;
  if auth.uid() is not null then
    if p_tenant is null or p_tenant not in (select app.member_tenant_ids()) then
      raise exception 'Not allowed' using errcode = '42501';
    end if;
    if p_type not in ('workflow.trigger', 'notification.new_lead', 'notification.invite', 'document.ingest',
                      'whatsapp.send_text', 'appointment.reminder') then
      raise exception 'Job type not allowed' using errcode = '42501';
    end if;
  end if;
  insert into app.jobs (tenant_id, type, payload, run_at, idempotency_key, max_attempts, priority)
  values (p_tenant, p_type, coalesce(p_payload, '{}'::jsonb), coalesce(p_run_at, now()),
          p_idempotency_key, least(greatest(p_max_attempts, 1), 25), p_priority)
  on conflict (idempotency_key) where idempotency_key is not null do nothing
  returning id into v_id;
  return v_id;
end;
$$;
