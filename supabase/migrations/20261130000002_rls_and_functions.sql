-- =============================================================================
-- Migration 0002: Row Level Security, grants and privileged functions
--
-- Principle: the `authenticated` role gets the minimum table privileges needed by
-- the application, and RLS restricts every row to the caller's tenants. Operations
-- that must cross that boundary (creating a tenant, changing a plan, enqueueing a
-- job) go through SECURITY DEFINER functions that re-check authorization in SQL.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Enable RLS everywhere (FORCE is not used: the table owner is the service context).
-- -----------------------------------------------------------------------------
alter table app.plans               enable row level security;
alter table app.tenants             enable row level security;
alter table app.profiles            enable row level security;
alter table app.tenant_members      enable row level security;
alter table app.platform_admins     enable row level security;
alter table app.tenant_invitations  enable row level security;
alter table app.leads               enable row level security;
alter table app.customers           enable row level security;
alter table app.activities          enable row level security;
alter table app.documents           enable row level security;
alter table app.document_chunks     enable row level security;
alter table app.ai_settings         enable row level security;
alter table app.conversations       enable row level security;
alter table app.messages            enable row level security;
alter table app.ai_usage            enable row level security;
alter table app.usage_counters      enable row level security;
alter table app.workflows           enable row level security;
alter table app.workflow_runs       enable row level security;
alter table app.outbound_messages   enable row level security;
alter table app.jobs                enable row level security;
alter table app.audit_logs          enable row level security;
alter table app.idempotency_keys    enable row level security;
alter table app.enquiries           enable row level security;

-- anon never touches the app schema.
revoke all on all tables in schema app from anon;
revoke all on all tables in schema app from authenticated;

-- -----------------------------------------------------------------------------
-- plans: readable by any signed-in user; writable only via platform-admin policy.
-- -----------------------------------------------------------------------------
grant select, insert, update on app.plans to authenticated;
create policy plans_select on app.plans for select to authenticated
  using (is_active or (select app.is_platform_admin()));
create policy plans_admin_insert on app.plans for insert to authenticated
  with check ((select app.is_platform_admin()));
create policy plans_admin_update on app.plans for update to authenticated
  using ((select app.is_platform_admin())) with check ((select app.is_platform_admin()));

-- -----------------------------------------------------------------------------
-- tenants: members read their tenant; owners/admins may edit name & settings only.
-- plan_id/status are changed exclusively through app.admin_update_tenant().
-- -----------------------------------------------------------------------------
grant select on app.tenants to authenticated;
grant update (name, settings) on app.tenants to authenticated;
create policy tenants_select on app.tenants for select to authenticated
  using (id in (select app.member_tenant_ids()) or (select app.is_platform_admin()));
create policy tenants_update on app.tenants for update to authenticated
  using (id in (select app.admin_tenant_ids()))
  with check (id in (select app.admin_tenant_ids()));

-- -----------------------------------------------------------------------------
-- profiles: users see themselves and co-members of their tenants.
-- -----------------------------------------------------------------------------
grant select on app.profiles to authenticated;
grant update (full_name) on app.profiles to authenticated;
create policy profiles_select on app.profiles for select to authenticated
  using (
    user_id = (select auth.uid())
    or user_id in (
      select m.user_id from app.tenant_members m
      where m.tenant_id in (select app.member_tenant_ids())
    )
    or (select app.is_platform_admin())
  );
create policy profiles_update_self on app.profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- tenant_members: members can list co-members; owners/admins manage membership.
-- Only owners may grant or modify the owner role (prevents privilege escalation).
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on app.tenant_members to authenticated;
create policy members_select on app.tenant_members for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()) or (select app.is_platform_admin()));
create policy members_insert on app.tenant_members for insert to authenticated
  with check (
    tenant_id in (select app.admin_tenant_ids())
    and (role <> 'owner' or tenant_id in (select app.owner_tenant_ids()))
  );
create policy members_update on app.tenant_members for update to authenticated
  using (
    tenant_id in (select app.admin_tenant_ids())
    and (role <> 'owner' or tenant_id in (select app.owner_tenant_ids()))
  )
  with check (
    tenant_id in (select app.admin_tenant_ids())
    and (role <> 'owner' or tenant_id in (select app.owner_tenant_ids()))
  );
create policy members_delete on app.tenant_members for delete to authenticated
  using (
    tenant_id in (select app.admin_tenant_ids())
    and (role <> 'owner' or tenant_id in (select app.owner_tenant_ids()))
  );

-- A tenant must always keep at least one owner.
create or replace function app.protect_last_owner()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  remaining integer;
begin
  if old.role = 'owner' and (tg_op = 'DELETE' or new.role <> 'owner') then
    select count(*) into remaining from app.tenant_members
    where tenant_id = old.tenant_id and role = 'owner' and user_id <> old.user_id;
    -- Allow cascades when the whole tenant is being deleted.
    if remaining = 0 and exists (select 1 from app.tenants t where t.id = old.tenant_id) then
      raise exception 'A business must keep at least one owner' using errcode = 'P0001';
    end if;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger tenant_members_protect_owner
  before update or delete on app.tenant_members
  for each row execute function app.protect_last_owner();

-- -----------------------------------------------------------------------------
-- platform_admins: a user may only check their own row. No write grants at all;
-- platform admins are provisioned out-of-band (scripts/make-platform-admin.ts).
-- -----------------------------------------------------------------------------
grant select on app.platform_admins to authenticated;
create policy platform_admins_self on app.platform_admins for select to authenticated
  using (user_id = (select auth.uid()));

-- -----------------------------------------------------------------------------
-- invitations: managed by tenant owners/admins.
-- -----------------------------------------------------------------------------
grant select, insert, delete on app.tenant_invitations to authenticated;
create policy invitations_select on app.tenant_invitations for select to authenticated
  using (tenant_id in (select app.admin_tenant_ids()));
create policy invitations_insert on app.tenant_invitations for insert to authenticated
  with check (tenant_id in (select app.admin_tenant_ids()));
create policy invitations_delete on app.tenant_invitations for delete to authenticated
  using (tenant_id in (select app.admin_tenant_ids()));

-- -----------------------------------------------------------------------------
-- Standard tenant-scoped tables: any member may read and write their tenant's rows.
-- Hard deletes are reserved for owners/admins (normal UI performs soft deletes).
-- -----------------------------------------------------------------------------
grant select, insert, update, delete on app.leads to authenticated;
create policy leads_select on app.leads for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy leads_insert on app.leads for insert to authenticated
  with check (tenant_id in (select app.member_tenant_ids()));
create policy leads_update on app.leads for update to authenticated
  using (tenant_id in (select app.member_tenant_ids()))
  with check (tenant_id in (select app.member_tenant_ids()));
create policy leads_delete on app.leads for delete to authenticated
  using (tenant_id in (select app.admin_tenant_ids()));

grant select, insert, update, delete on app.customers to authenticated;
create policy customers_select on app.customers for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy customers_insert on app.customers for insert to authenticated
  with check (tenant_id in (select app.member_tenant_ids()));
create policy customers_update on app.customers for update to authenticated
  using (tenant_id in (select app.member_tenant_ids()))
  with check (tenant_id in (select app.member_tenant_ids()));
create policy customers_delete on app.customers for delete to authenticated
  using (tenant_id in (select app.admin_tenant_ids()));

-- Activities are an append-only timeline for members.
grant select, insert on app.activities to authenticated;
create policy activities_select on app.activities for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy activities_insert on app.activities for insert to authenticated
  with check (tenant_id in (select app.member_tenant_ids()));

-- Knowledge base: members read; owners/admins upload and delete.
grant select, insert, update on app.documents to authenticated;
create policy documents_select on app.documents for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy documents_insert on app.documents for insert to authenticated
  with check (tenant_id in (select app.admin_tenant_ids()));
create policy documents_update on app.documents for update to authenticated
  using (tenant_id in (select app.admin_tenant_ids()))
  with check (tenant_id in (select app.admin_tenant_ids()));

-- Chunks are written by the ingestion worker (service context) only.
grant select on app.document_chunks to authenticated;
create policy chunks_select on app.document_chunks for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));

grant select, insert, update on app.ai_settings to authenticated;
create policy ai_settings_select on app.ai_settings for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy ai_settings_insert on app.ai_settings for insert to authenticated
  with check (tenant_id in (select app.admin_tenant_ids()));
create policy ai_settings_update on app.ai_settings for update to authenticated
  using (tenant_id in (select app.admin_tenant_ids()))
  with check (tenant_id in (select app.admin_tenant_ids()));

grant select, insert, update on app.conversations to authenticated;
create policy conversations_select on app.conversations for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy conversations_insert on app.conversations for insert to authenticated
  with check (tenant_id in (select app.member_tenant_ids()));
create policy conversations_update on app.conversations for update to authenticated
  using (tenant_id in (select app.member_tenant_ids()))
  with check (tenant_id in (select app.member_tenant_ids()));

grant select, insert on app.messages to authenticated;
create policy messages_select on app.messages for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy messages_insert on app.messages for insert to authenticated
  with check (tenant_id in (select app.member_tenant_ids()));

grant select, insert on app.ai_usage to authenticated;
create policy ai_usage_select on app.ai_usage for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()) or (select app.is_platform_admin()));
create policy ai_usage_insert on app.ai_usage for insert to authenticated
  with check (tenant_id in (select app.member_tenant_ids()));

-- Counters are only modified through app.consume_quota().
grant select on app.usage_counters to authenticated;
create policy usage_counters_select on app.usage_counters for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()) or (select app.is_platform_admin()));

grant select, insert, update on app.workflows to authenticated;
create policy workflows_select on app.workflows for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy workflows_insert on app.workflows for insert to authenticated
  with check (tenant_id in (select app.admin_tenant_ids()));
create policy workflows_update on app.workflows for update to authenticated
  using (tenant_id in (select app.admin_tenant_ids()))
  with check (tenant_id in (select app.admin_tenant_ids()));

grant select, update on app.workflow_runs to authenticated;
create policy workflow_runs_select on app.workflow_runs for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));
create policy workflow_runs_update on app.workflow_runs for update to authenticated
  using (tenant_id in (select app.admin_tenant_ids()))
  with check (tenant_id in (select app.admin_tenant_ids()));

grant select on app.outbound_messages to authenticated;
create policy outbound_select on app.outbound_messages for select to authenticated
  using (tenant_id in (select app.member_tenant_ids()));

-- Jobs: tenant admins may observe their own jobs; all writes via functions/service.
grant select on app.jobs to authenticated;
create policy jobs_select on app.jobs for select to authenticated
  using (tenant_id in (select app.admin_tenant_ids()) or (select app.is_platform_admin()));

-- Audit log: append-only. Tenant owners/admins read their tenant's log; platform
-- admins read everything. No UPDATE/DELETE grant exists for application roles.
grant select, insert on app.audit_logs to authenticated;
create policy audit_select on app.audit_logs for select to authenticated
  using (tenant_id in (select app.admin_tenant_ids()) or (select app.is_platform_admin()));
create policy audit_insert on app.audit_logs for insert to authenticated
  with check (
    actor_user_id = (select auth.uid())
    and (tenant_id is null or tenant_id in (select app.member_tenant_ids()) or (select app.is_platform_admin()))
  );

-- idempotency_keys: service context only (no grants, no policies).

grant select, update (status) on app.enquiries to authenticated;
create policy enquiries_admin_select on app.enquiries for select to authenticated
  using ((select app.is_platform_admin()));
create policy enquiries_admin_update on app.enquiries for update to authenticated
  using ((select app.is_platform_admin())) with check ((select app.is_platform_admin()));

grant usage, select on all sequences in schema app to authenticated;

-- -----------------------------------------------------------------------------
-- Privileged functions
-- -----------------------------------------------------------------------------

-- Create a business for the current user and make them its owner.
create or replace function app.create_tenant(p_name text, p_slug text, p_settings jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid;
  v_owned integer;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  select count(*) into v_owned from app.tenant_members
  where user_id = v_uid and role = 'owner';
  if v_owned >= 5 then
    raise exception 'Business limit reached for this account' using errcode = 'P0001';
  end if;

  insert into app.tenants (name, slug, plan_id, status, trial_ends_at, widget_key, settings, created_by)
  values (
    p_name,
    p_slug,
    'starter',
    'trial',
    now() + interval '14 days',
    'wk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
    coalesce(p_settings, '{}'::jsonb),
    v_uid
  )
  returning id into v_tenant;

  insert into app.tenant_members (tenant_id, user_id, role) values (v_tenant, v_uid, 'owner');
  insert into app.ai_settings (tenant_id, assistant_name, updated_by)
  values (v_tenant, left(p_name, 40) || ' Assistant', v_uid);

  insert into app.audit_logs (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id)
  values (v_tenant, v_uid, 'user', 'tenant.create', 'tenant', v_tenant::text);

  return v_tenant;
end;
$$;
revoke all on function app.create_tenant(text, text, jsonb) from public;
grant execute on function app.create_tenant(text, text, jsonb) to authenticated;

-- Platform-admin-only update of commercial fields (plan, status, trial end).
create or replace function app.admin_update_tenant(
  p_tenant uuid, p_plan text, p_status text, p_trial_ends_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_platform_admin() then
    raise exception 'Platform admin privileges required' using errcode = '42501';
  end if;
  update app.tenants set
    plan_id = coalesce(p_plan, plan_id),
    status = coalesce(p_status, status),
    trial_ends_at = coalesce(p_trial_ends_at, trial_ends_at)
  where id = p_tenant;
  if not found then
    raise exception 'Tenant not found' using errcode = 'P0002';
  end if;
  insert into app.audit_logs (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id, metadata)
  values (p_tenant, auth.uid(), 'platform_admin', 'tenant.admin_update', 'tenant', p_tenant::text,
          jsonb_build_object('plan', p_plan, 'status', p_status));
end;
$$;
revoke all on function app.admin_update_tenant(uuid, text, text, timestamptz) from public;
grant execute on function app.admin_update_tenant(uuid, text, text, timestamptz) to authenticated;

-- Rotate the public widget key (e.g. after it was abused).
create or replace function app.rotate_widget_key(p_tenant uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text := 'wk_' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if p_tenant not in (select app.admin_tenant_ids()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  update app.tenants set widget_key = v_key where id = p_tenant;
  insert into app.audit_logs (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id)
  values (p_tenant, auth.uid(), 'user', 'tenant.rotate_widget_key', 'tenant', p_tenant::text);
  return v_key;
end;
$$;
revoke all on function app.rotate_widget_key(uuid) from public;
grant execute on function app.rotate_widget_key(uuid) to authenticated;

-- Enqueue a background job from a request transaction (atomic with the data change).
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
  if auth.uid() is not null
     and p_tenant is not null
     and p_tenant not in (select app.member_tenant_ids()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_type !~ '^[a-z_]+\.[a-z_]+$' then
    raise exception 'Invalid job type' using errcode = '22023';
  end if;
  insert into app.jobs (tenant_id, type, payload, run_at, idempotency_key, max_attempts, priority)
  values (p_tenant, p_type, coalesce(p_payload, '{}'::jsonb), coalesce(p_run_at, now()),
          p_idempotency_key, p_max_attempts, p_priority)
  on conflict (idempotency_key) where idempotency_key is not null do nothing
  returning id into v_id;
  return v_id;
end;
$$;
revoke all on function app.enqueue_job(uuid, text, jsonb, timestamptz, text, integer, integer) from public;
grant execute on function app.enqueue_job(uuid, text, jsonb, timestamptz, text, integer, integer) to authenticated;

-- Atomically consume quota. Returns the new counter value, or -1 when the limit
-- would be exceeded (nothing is consumed in that case). p_limit null = unlimited.
create or replace function app.consume_quota(
  p_tenant uuid, p_metric text, p_amount bigint, p_limit bigint
)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period text := to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM');
  v_value bigint;
begin
  if auth.uid() is not null and p_tenant not in (select app.member_tenant_ids()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  if p_amount < 0 then
    raise exception 'Amount must be positive' using errcode = '22023';
  end if;
  if p_limit is not null and p_amount > p_limit then
    return -1;
  end if;

  insert into app.usage_counters as c (tenant_id, period, metric, value)
  values (p_tenant, v_period, p_metric, p_amount)
  on conflict (tenant_id, period, metric) do update
    set value = c.value + excluded.value, updated_at = now()
    where p_limit is null or c.value + excluded.value <= p_limit
  returning c.value into v_value;

  return coalesce(v_value, -1);
end;
$$;
revoke all on function app.consume_quota(uuid, text, bigint, bigint) from public;
grant execute on function app.consume_quota(uuid, text, bigint, bigint) to authenticated;

-- Accept an invitation by token hash for the current user.
create or replace function app.accept_invitation(p_token_hash text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_inv app.tenant_invitations%rowtype;
  v_email text;
begin
  if v_uid is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  select * into v_inv from app.tenant_invitations
  where token_hash = p_token_hash and accepted_at is null and expires_at > now()
  for update;
  if not found then
    raise exception 'Invitation is invalid or has expired' using errcode = 'P0002';
  end if;
  select email into v_email from auth.users where id = v_uid;
  if lower(coalesce(v_email, '')) <> lower(v_inv.email) then
    raise exception 'This invitation was sent to a different email address' using errcode = '42501';
  end if;
  insert into app.tenant_members (tenant_id, user_id, role)
  values (v_inv.tenant_id, v_uid, v_inv.role)
  on conflict (tenant_id, user_id) do nothing;
  update app.tenant_invitations set accepted_at = now() where id = v_inv.id;
  insert into app.audit_logs (tenant_id, actor_user_id, actor_type, action, entity_type, entity_id)
  values (v_inv.tenant_id, v_uid, 'user', 'member.join', 'invitation', v_inv.id::text);
  return v_inv.tenant_id;
end;
$$;
revoke all on function app.accept_invitation(text) from public;
grant execute on function app.accept_invitation(text) to authenticated;

-- Membership helpers are callable by authenticated (they only describe the caller).
grant execute on function app.member_tenant_ids() to authenticated;
grant execute on function app.admin_tenant_ids() to authenticated;
grant execute on function app.owner_tenant_ids() to authenticated;
grant execute on function app.is_platform_admin() to authenticated;

-- -----------------------------------------------------------------------------
-- Reference data: default subscription plans (prices in INR, editable by admins).
-- -----------------------------------------------------------------------------
insert into app.plans (id, name, description, price_inr_monthly, limits, features, sort_order) values
  ('starter', 'Starter', 'For solo founders and small shops getting started with automation.', 1999,
   '{"leads_per_month": 500, "documents": 20, "storage_mb": 100, "ai_messages_per_month": 1000, "members": 2, "workflows": 3, "whatsapp_enabled": false}',
   array['Website chatbot trained on your documents', 'Lead capture forms', '3 follow-up workflows', 'Email notifications'], 10),
  ('growth', 'Growth', 'For growing teams that want more automation and WhatsApp.', 4999,
   '{"leads_per_month": 3000, "documents": 100, "storage_mb": 1000, "ai_messages_per_month": 6000, "members": 5, "workflows": 15, "whatsapp_enabled": true}',
   array['Everything in Starter', 'WhatsApp follow-ups', '15 workflows', 'Team members & roles', 'Analytics dashboard'], 20),
  ('pro', 'Pro', 'For established businesses with high volumes.', 9999,
   '{"leads_per_month": 15000, "documents": 500, "storage_mb": 5000, "ai_messages_per_month": 25000, "members": 20, "workflows": 50, "whatsapp_enabled": true}',
   array['Everything in Growth', 'Priority support', '50 workflows', 'Higher AI limits'], 30),
  ('enterprise', 'Enterprise', 'Custom limits, onboarding and SLAs.', 0,
   '{"leads_per_month": null, "documents": null, "storage_mb": null, "ai_messages_per_month": null, "members": null, "workflows": null, "whatsapp_enabled": true}',
   array['Custom limits', 'Dedicated onboarding', 'SLA'], 40)
on conflict (id) do nothing;

-- Private storage bucket for knowledge documents (Supabase Storage).
insert into storage.buckets (id, name, public)
values ('documents', 'documents', false)
on conflict (id) do nothing;
