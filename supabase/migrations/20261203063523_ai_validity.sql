-- The browser receives provider metadata only. Vault access belongs to service-role RPCs.
create schema if not exists vault;
create extension if not exists supabase_vault with schema vault;

insert into public.ai_providers (priority, provider)
select preset.priority, preset.provider
from (values (1, 'gemini'), (2, 'groq'), (3, 'openrouter')) as preset(priority, provider)
where not exists (select 1 from public.ai_providers where priority = preset.priority);

alter table public.ai_providers
  add column if not exists consecutive_failures smallint not null default 0;

create table if not exists public.ai_validity_rate (
  actor_id uuid not null,
  slot_minute timestamptz not null,
  requests integer not null,
  primary key (actor_id, slot_minute)
);
alter table public.ai_validity_rate enable row level security;
revoke all on public.ai_validity_rate from public, anon, authenticated;
grant all on public.ai_validity_rate to service_role;

create or replace function public.allow_validity_request(actor uuid)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  minute timestamptz := date_trunc('minute', now());
  used integer;
begin
  delete from public.ai_validity_rate where actor_id = actor and slot_minute < minute - interval '1 hour';
  insert into public.ai_validity_rate (actor_id, slot_minute, requests) values (actor, minute, 1)
  on conflict (actor_id, slot_minute) do update set requests = least(ai_validity_rate.requests + 1, 13)
  returning requests into used;
  return used <= 12;
end;
$$;

create or replace function public.save_ai_slot(slot_priority smallint, config jsonb, new_key text, actor uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  saved public.ai_providers;
  secret_id uuid;
  previous_claim text := current_setting('request.jwt.claim.sub', true);
  next_provider text := config ->> 'provider';
begin
  if not exists (select 1 from public.admin_users where user_id = actor and active and role = 'owner') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('encarte.ai_slots', 0));
  select * into saved from public.ai_providers where priority = slot_priority for update;
  if slot_priority not between 1 and 3 then raise exception 'invalid_ai_slot'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);

  if config is null then
    delete from public.ai_providers where id = saved.id;
    if saved.vault_secret_id is not null then delete from vault.secrets where id = saved.vault_secret_id; end if;
  else
    secret_id := saved.vault_secret_id;
    if (saved.provider is distinct from next_provider or saved.base_url is distinct from (config ->> 'base_url')) and secret_id is not null and new_key is null then
      delete from vault.secrets where id = secret_id;
      secret_id := null;
    end if;
    if new_key is not null then
      if secret_id is null then secret_id := vault.create_secret(new_key);
      else perform vault.update_secret(secret_id, new_key); end if;
    end if;
    if saved.id is null then
      insert into public.ai_providers (
        priority, provider, model, base_url, vault_secret_id, key_last4, active, daily_limit
      ) values (
        slot_priority, next_provider, config ->> 'model', config ->> 'base_url', secret_id,
        right(new_key, 4), (config ->> 'active')::boolean, (config ->> 'daily_limit')::int
      );
    else
      update public.ai_providers p set
        provider = next_provider, model = config ->> 'model', base_url = config ->> 'base_url',
        vault_secret_id = secret_id,
        key_last4 = case when new_key is not null then right(new_key, 4)
          when secret_id is null then null else saved.key_last4 end,
        active = (config ->> 'active')::boolean, daily_limit = (config ->> 'daily_limit')::int,
        status = 'unconfigured', paused_until = null, consecutive_failures = 0
      where p.id = saved.id;
    end if;
    if new_key is not null then
      insert into public.admin_logs (actor_id, action, entity_table, after_data)
      values (actor, 'ai_key_changed', 'ai_providers', jsonb_build_object('priority', slot_priority));
    end if;
  end if;
  perform set_config('request.jwt.claim.sub', coalesce(previous_claim, ''), true);
end;
$$;

create or replace function public.reorder_ai_slots(priorities smallint[], actor uuid)
returns void language plpgsql security invoker set search_path = ''
as $$
declare
  original_count integer;
  old_claim text := current_setting('request.jwt.claim.sub', true);
begin
  if not exists (select 1 from public.admin_users where user_id = actor and active and role = 'owner') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('encarte.ai_slots', 0));
  select count(*) into original_count from public.ai_providers;
  if cardinality(priorities) <> original_count
    or (select count(*) from public.ai_providers where priority = any(priorities)) <> original_count then
    raise exception 'invalid_ai_order';
  end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  set constraints public.ai_providers_priority_key deferred;
  update public.ai_providers p set priority = item.position
  from unnest(priorities) with ordinality as item(priority, position)
  where p.priority = item.priority and p.priority <> item.position;
  perform set_config('request.jwt.claim.sub', coalesce(old_claim, ''), true);
end;
$$;

create or replace function public.ai_slot_key(slot_id uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select secret.decrypted_secret from vault.decrypted_secrets secret
  join public.ai_providers slot on slot.vault_secret_id = secret.id
  where slot.id = slot_id;
$$;

create or replace function public.reserve_ai_slot(slot_id uuid, tested boolean default false)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  update public.ai_providers
  set usage_count = case when usage_date = today then usage_count + 1 else 1 end,
    usage_date = today, last_used_at = now()
  where id = slot_id and vault_secret_id is not null and model is not null
    and (tested or (active and (paused_until is null or paused_until <= now())))
    and (usage_date is distinct from today or daily_limit is null or usage_count < daily_limit);
  return found;
end;
$$;
revoke all on function public.allow_validity_request(uuid), public.save_ai_slot(smallint,jsonb,text,uuid),
  public.reorder_ai_slots(smallint[],uuid), public.ai_slot_key(uuid), public.reserve_ai_slot(uuid,boolean)
  from public, anon, authenticated;
grant execute on function public.allow_validity_request(uuid), public.save_ai_slot(smallint,jsonb,text,uuid),
  public.reorder_ai_slots(smallint[],uuid), public.ai_slot_key(uuid), public.reserve_ai_slot(uuid,boolean)
  to service_role;

create or replace function public.record_ai_slot_result(
  slot_id uuid, slot_provider text, slot_model text, result_status text, proposed_pause timestamptz
)
returns void language sql security invoker set search_path = ''
as $$
  update public.ai_providers
  set status = result_status,
    consecutive_failures = case when result_status = 'ok' then 0 else least(consecutive_failures + 1, 10) end,
    paused_until = case
      when result_status = 'ok' then null
      when result_status = 'error' and consecutive_failures = 0 then null
      else proposed_pause
    end
  where id = slot_id and provider = slot_provider and model is not distinct from slot_model;
$$;
revoke all on function public.record_ai_slot_result(uuid,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.record_ai_slot_result(uuid,text,text,text,timestamptz) to service_role;
