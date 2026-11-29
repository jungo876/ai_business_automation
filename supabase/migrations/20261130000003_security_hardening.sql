-- =============================================================================
-- Migration 0003: security hardening from the internal security review
--   * Members may not soft-delete leads/customers (admins only), enforced in the DB.
--   * enqueue_job: authenticated callers must target a tenant they belong to and may
--     only enqueue an allow-listed set of job types.
--   * consume_quota: for authenticated callers the limit is read from the tenant's
--     plan, never trusted from the caller.
--   * Remove the blanket sequence grant (identity columns don't need it).
-- =============================================================================

create or replace function app.guard_soft_delete()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  -- Only enforced for end users (service context has no auth.uid()).
  if auth.uid() is not null
     and new.deleted_at is distinct from old.deleted_at
     and new.tenant_id not in (select app.admin_tenant_ids()) then
    raise exception 'Only owners and admins can delete or restore records' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists leads_guard_soft_delete on app.leads;
create trigger leads_guard_soft_delete before update of deleted_at on app.leads
  for each row execute function app.guard_soft_delete();
drop trigger if exists customers_guard_soft_delete on app.customers;
create trigger customers_guard_soft_delete before update of deleted_at on app.customers
  for each row execute function app.guard_soft_delete();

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
    if p_type not in ('workflow.trigger', 'notification.new_lead', 'notification.invite', 'document.ingest') then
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
  v_limit bigint := p_limit;
  v_key text;
begin
  if p_amount < 0 then
    raise exception 'Amount must be positive' using errcode = '22023';
  end if;
  if auth.uid() is not null then
    if p_tenant not in (select app.member_tenant_ids()) then
      raise exception 'Not allowed' using errcode = '42501';
    end if;
    -- Never trust a caller-supplied limit: read it from the tenant's plan.
    v_key := case p_metric
      when 'ai_messages' then 'ai_messages_per_month'
      when 'leads' then 'leads_per_month'
      else null end;
    if v_key is not null then
      select nullif(p.limits ->> v_key, '')::bigint into v_limit
      from app.tenants t join app.plans p on p.id = t.plan_id where t.id = p_tenant;
    end if;
  end if;
  if v_limit is not null and p_amount > v_limit then
    return -1;
  end if;

  insert into app.usage_counters as c (tenant_id, period, metric, value)
  values (p_tenant, v_period, p_metric, p_amount)
  on conflict (tenant_id, period, metric) do update
    set value = c.value + excluded.value, updated_at = now()
    where v_limit is null or c.value + excluded.value <= v_limit
  returning c.value into v_value;

  return coalesce(v_value, -1);
end;
$$;

revoke usage, select on all sequences in schema app from authenticated;
