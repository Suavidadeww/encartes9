-- Claim expired flyers before touching Storage and finalize only after cleanup succeeds.
create or replace function public.expired_flyer_batch(dry_run boolean)
returns table (id uuid, token uuid, paths text[])
language plpgsql security invoker
set search_path = ''
as $$
declare
  limits jsonb := app_private.flyer_limits();
  flyer public.flyers;
  prefix text;
begin
  for flyer in
    select f.* from public.flyers f
    where (f.purge_token is not null and (f.purge_claimed_at is null or f.purge_claimed_at < now() - interval '10 minutes'))
      or (f.purge_token is null and (
        f.deleted_at is not null
        or (f.status = 'draft' and f.updated_at < now() - make_interval(days => (limits ->> 'abandoned_draft_days')::int))
        or (f.status in ('published', 'scheduled', 'unpublished') and
          f.valid_until < now() - make_interval(hours => (limits ->> 'purge_grace_hours')::int))
      ))
    order by coalesce(f.purge_claimed_at, f.valid_until, f.updated_at), f.id
    for update skip locked
    limit 12
  loop
    id := flyer.id;
    prefix := 'flyers/' || flyer.city_id || '/' || flyer.supermarket_id || '/' || flyer.id || '/';
    select coalesce(array_agg(distinct path) filter (where path is not null), '{}')
    into paths
    from (
      select file.storage_path as path from public.flyer_files file where file.flyer_id = flyer.id
      union all
      select thumb.value from public.flyer_files file
      cross join lateral jsonb_each_text(file.thumb_paths) thumb where file.flyer_id = flyer.id
      union all
      select object.name from storage.objects object
      where object.bucket_id = 'flyers' and starts_with(object.name, prefix)
    ) as stored;
    if dry_run then token := null;
    else
      token := gen_random_uuid();
      update public.flyers f set purge_token = token, purge_claimed_at = now() where f.id = flyer.id;
      insert into public.daily_stats (
        stat_date, event_type, dimension_key, city_id, entity_id, entity_label, supermarket_name, total
      )
      select (v.created_at at time zone 'America/Sao_Paulo')::date, 'flyer_view',
        'flyer:' || flyer.id, flyer.city_id, flyer.id, flyer.title, max(v.supermarket_name), count(*)
      from public.flyer_views v where v.flyer_id = flyer.id
      group by (v.created_at at time zone 'America/Sao_Paulo')::date
      on conflict (stat_date, event_type, dimension_key)
      do update set total = greatest(public.daily_stats.total, excluded.total);
    end if;
    return next;
  end loop;
end;
$$;

create or replace function public.finish_flyer_purge(target uuid, lease uuid, storage_removed boolean)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  flyer public.flyers;
begin
  select * into flyer from public.flyers where id = target and purge_token = lease for update;
  if not found then return false; end if;
  if not storage_removed or exists (
    select 1 from storage.objects o
    where o.bucket_id = 'flyers' and (
      starts_with(o.name, 'flyers/' || flyer.city_id || '/' || flyer.supermarket_id || '/' || flyer.id || '/')
      or exists (select 1 from public.flyer_files f where f.flyer_id = target and (
        f.storage_path = o.name or f.thumb_paths ->> '480' = o.name or f.thumb_paths ->> '960' = o.name
      ))
    )
  ) then
    update public.flyers set purge_failed_at = now(), purge_claimed_at = null where id = target;
    return false;
  end if;

  if flyer.status <> 'draft' then
    insert into public.flyer_tombstones (city_id, supermarket_id, slug, title)
    values (flyer.city_id, flyer.supermarket_id, flyer.slug, flyer.title)
    on conflict (city_id, slug) do nothing;
  end if;
  insert into public.admin_logs (action, entity_table, entity_id, before_data)
  values ('auto_purge', 'flyers', flyer.id, jsonb_build_object('slug', flyer.slug, 'title', flyer.title));
  delete from public.flyers where id = target;
  return true;
end;
$$;

create or replace function public.flyer_orphans()
returns setof text language sql security invoker set search_path = ''
as $$
  select object.name from storage.objects object
  where object.bucket_id = 'flyers'
    and object.created_at < now() - interval '24 hours'
    and not exists (select 1 from public.flyer_files file where file.storage_path = object.name)
    and not exists (
      select 1 from public.flyer_files file where file.thumb_paths ->> '480' = object.name or file.thumb_paths ->> '960' = object.name
    )
  order by object.created_at, object.name limit 200;
$$;

revoke all on function public.expired_flyer_batch(boolean), public.finish_flyer_purge(uuid, uuid, boolean),
  public.flyer_orphans() from public, anon, authenticated;
grant execute on function public.expired_flyer_batch(boolean), public.finish_flyer_purge(uuid, uuid, boolean),
  public.flyer_orphans() to service_role;
create index if not exists flyer_thumb_480_idx on public.flyer_files ((thumb_paths ->> '480'));
create index if not exists flyer_thumb_960_idx on public.flyer_files ((thumb_paths ->> '960'));

create or replace function app_private.publish_due_flyers()
returns void language sql set search_path = ''
as $$
  update public.flyers f set status = 'published'
  where f.status = 'scheduled' and f.deleted_at is null and f.purge_token is null
    and f.valid_from <= now() and f.valid_until >= now();
$$;
revoke all on function app_private.publish_due_flyers() from public, anon, authenticated;

create or replace function app_private.flyer_gone(city_slug text, flyer_slug text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.flyer_tombstones t join public.cities c on c.id = t.city_id
    where c.slug = city_slug and t.slug = flyer_slug
  ) or exists (
    select 1 from public.flyers f join public.cities c on c.id = f.city_id
    where c.slug = city_slug and f.slug = flyer_slug
      and f.status in ('published', 'unpublished') and (f.valid_until < now() or f.deleted_at is not null)
  );
$$;
grant usage on schema app_private to anon;
revoke all on function app_private.flyer_gone(text, text) from public, anon, authenticated;
grant execute on function app_private.flyer_gone(text, text) to anon, authenticated, service_role;

create or replace function public.flyer_gone(city_slug text, flyer_slug text)
returns boolean language sql stable security invoker set search_path = ''
as $$ select app_private.flyer_gone(city_slug, flyer_slug); $$;
revoke all on function public.flyer_gone(text, text) from public, anon, authenticated;
grant execute on function public.flyer_gone(text, text) to anon, authenticated, service_role;

create or replace function app_private.flyer_alerts()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select case when (select app_private.is_admin()) then jsonb_build_object(
    'expires_soon', (
      select count(*) from public.flyers where status = 'published' and deleted_at is null
        and valid_until between now() and now() + interval '2 days'
    ),
    'failed_purge', (select count(*) from public.flyers where purge_failed_at is not null),
    'ai_unavailable', (select app_private.is_owner())
      and exists (select 1 from public.ai_providers where active)
      and not exists (
        select 1 from public.ai_providers where active
          and (paused_until is null or paused_until <= now())
          and (daily_limit is null or usage_date is distinct from (now() at time zone 'America/Sao_Paulo')::date
            or usage_count < daily_limit)
      )
  ) else null end;
$$;
revoke all on function app_private.flyer_alerts() from public, anon, authenticated;
grant execute on function app_private.flyer_alerts() to authenticated;
create or replace function public.flyer_alerts()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select app_private.flyer_alerts(); $$;
revoke all on function public.flyer_alerts() from public, anon, authenticated;
grant execute on function public.flyer_alerts() to authenticated;
