-- Add searchable catalog fields, a single default city and scoped market history.
alter table public.cities
  add column if not exists search_name text generated always as (app_private.normalize_search(name)) stored,
  add column if not exists is_default boolean not null default false;

alter table public.categories
  add column if not exists search_name text generated always as (app_private.normalize_search(name)) stored;

alter table public.cities drop constraint if exists cities_default_must_be_active;
alter table public.cities add constraint cities_default_must_be_active
  check (not is_default or (active and deleted_at is null));

create unique index if not exists cities_one_default_idx on public.cities (is_default) where is_default;
create index if not exists cities_search_trgm_idx on public.cities using gin (search_name extensions.gin_trgm_ops);
create index if not exists categories_search_trgm_idx on public.categories using gin (search_name extensions.gin_trgm_ops);
create index if not exists admin_logs_entity_history_idx on public.admin_logs (entity_table, entity_id, created_at desc, id desc);
grant select (is_default) on public.cities to anon;

create or replace function public.set_default_city(target_city_id uuid)
returns boolean
language plpgsql security invoker
set search_path = ''
as $$
begin
  if not (select app_private.is_owner()) then
    raise insufficient_privilege using message = 'Only an owner can set the default city';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('encarte.default_city', 0));

  if target_city_id is not null then
    perform 1 from public.cities where id = target_city_id and active and deleted_at is null for update;
    if not found then return false; end if;
  end if;

  update public.cities set is_default = false
  where is_default and id is distinct from target_city_id;

  if target_city_id is not null then
    update public.cities set is_default = true where id = target_city_id and not is_default;
  end if;
  return true;
end;
$$;
revoke all on function public.set_default_city(uuid) from public, anon, authenticated;
grant execute on function public.set_default_city(uuid) to authenticated;

create or replace function app_private.read_supermarket_history(target_market_id uuid, row_offset integer)
returns table (id uuid, action text, created_at timestamptz, changed_fields text[])
language sql stable security definer
set search_path = ''
as $$
  select log.id,
    case
      when log.action = 'update' and log.before_data ->> 'deleted_at' is null
        and log.after_data ->> 'deleted_at' is not null then 'archive'
      when log.action = 'update' and log.before_data -> 'active' is distinct from log.after_data -> 'active'
        then case when log.after_data ->> 'active' = 'true' then 'activate' else 'deactivate' end
      else log.action
    end,
    log.created_at,
    array(
      select field
      from unnest(array[
        'name', 'slug', 'city_id', 'category_id', 'logo_url', 'address', 'phone',
        'whatsapp', 'website_url', 'social_links', 'description', 'active', 'deleted_at'
      ]) as allowed(field)
      where log.action = 'update' and log.before_data -> field is distinct from log.after_data -> field
    )
  from public.admin_logs log
  where (select app_private.is_admin())
    and log.entity_table = 'supermarkets' and log.entity_id = target_market_id
  order by log.created_at desc, log.id desc
  limit 21 offset greatest(row_offset, 0);
$$;
revoke all on function app_private.read_supermarket_history(uuid, integer) from public, anon, authenticated;
grant execute on function app_private.read_supermarket_history(uuid, integer) to authenticated;

create or replace function public.supermarket_history(target_market_id uuid, row_offset integer)
returns table (id uuid, action text, created_at timestamptz, changed_fields text[])
language sql stable security invoker
set search_path = ''
as $$
  select * from app_private.read_supermarket_history(target_market_id, row_offset);
$$;
revoke all on function public.supermarket_history(uuid, integer) from public, anon, authenticated;
grant execute on function public.supermarket_history(uuid, integer) to authenticated;
