-- A direct upload belongs to a city and can omit both catalog associations.
alter table public.flyers
  alter column supermarket_id drop not null,
  alter column category_id drop not null,
  add constraint flyer_catalog_association check ((supermarket_id is null) = (category_id is null));

alter table public.flyer_tombstones alter column supermarket_id drop not null;

drop policy if exists public_current on public.flyers;
create policy public_current on public.flyers for select to anon using (
  status = 'published' and deleted_at is null and valid_from <= now() and valid_until >= now()
  and (supermarket_id is null or exists (
    select 1 from public.supermarkets s where s.id = supermarket_id and s.active and s.deleted_at is null
  ))
  and exists (select 1 from public.cities c where c.id = city_id and c.active and c.deleted_at is null)
);

create or replace view public.public_flyers_v with (security_invoker = true) as
select f.id, f.city_id, f.supermarket_id, f.category_id, f.title, f.slug, f.description,
  f.valid_from, f.valid_until, c.slug as city_slug, m.name as supermarket_name, m.slug as supermarket_slug,
  coalesce(m.search_name, app_private.normalize_search(f.title)) as supermarket_search_name
from public.flyers f
join public.cities c on c.id = f.city_id and c.active and c.deleted_at is null
left join public.public_supermarkets_v m on m.id = f.supermarket_id and m.city_id = f.city_id
where f.status = 'published' and f.deleted_at is null
  and (f.supermarket_id is null or m.id is not null)
  and f.valid_from <= now() and f.valid_until >= now();

create or replace function app_private.write_flyer(
  flyer_id uuid, expected_version timestamptz, operation text, fields jsonb
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  current_flyer public.flyers;
  target_market public.supermarkets;
  target_city uuid;
  limits jsonb := app_private.flyer_limits();
  local_today date := (now() at time zone 'America/Sao_Paulo')::date;
  start_day date;
  end_day date;
  starts timestamptz;
  ends timestamptz;
  target_status text;
  source text;
  confidence numeric;
  evidence text;
  target_title text;
  target_slug text;
  target_category uuid;
  target_description text;
  total_pages bigint;
begin
  if not (select app_private.is_admin()) then raise insufficient_privilege; end if;
  if operation not in ('save', 'publish', 'schedule', 'unpublish', 'archive') then
    raise exception 'invalid_operation' using errcode = '22023';
  end if;

  if flyer_id is not null then
    select * into current_flyer from public.flyers
    where id = flyer_id and deleted_at is null and purge_token is null for update;
    if not found or current_flyer.updated_at is distinct from expected_version then
      raise exception 'flyer_changed' using errcode = '40001';
    end if;
  elsif operation <> 'save' then
    raise exception 'save_draft_first' using errcode = '22023';
  end if;

  if operation in ('archive', 'unpublish') then
    update public.flyers set status = case when status = 'draft' then 'draft' else 'unpublished' end,
      deleted_at = case when operation = 'archive' then now() else deleted_at end
    where id = flyer_id returning * into current_flyer;
    return to_jsonb(current_flyer);
  end if;

  if flyer_id is not null and current_flyer.supermarket_id is distinct from (fields ->> 'supermarket_id')::uuid then
    raise exception 'invalid_supermarket' using errcode = '22023';
  end if;

  if fields ->> 'supermarket_id' is not null then
    select * into target_market from public.supermarkets
    where id = (fields ->> 'supermarket_id')::uuid
      and (deleted_at is null or id = current_flyer.supermarket_id);
    if not found then raise exception 'invalid_supermarket' using errcode = '22023'; end if;
    target_city := target_market.city_id;

    target_category := (fields ->> 'category_id')::uuid;
    if not exists (
      select 1 from public.categories where id = target_category
        and (deleted_at is null or id = current_flyer.category_id)
    ) then raise exception 'invalid_category' using errcode = '22023'; end if;
  elsif flyer_id is not null then
    target_city := current_flyer.city_id;
  else
    select c.id into target_city from public.cities c
    where c.active and c.deleted_at is null
    order by c.is_default desc, c.name, c.id limit 1;
    if not found then raise exception 'inactive_market_or_city' using errcode = '22023'; end if;
  end if;

  target_title := btrim(coalesce(fields ->> 'title', ''));
  target_slug := btrim(coalesce(fields ->> 'slug', ''));
  target_description := nullif(btrim(coalesce(fields ->> 'description', '')), '');
  if char_length(target_title) not between 1 and 160 or char_length(target_slug) > 140
    or target_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or char_length(target_description) > 2000 then
    raise exception 'invalid_flyer_fields' using errcode = '22023';
  end if;
  if current_flyer.status in ('published', 'scheduled', 'unpublished') and current_flyer.slug <> target_slug then
    raise exception 'public_slug_locked' using errcode = '22023';
  end if;
  if (flyer_id is null or current_flyer.slug <> target_slug) and exists (
    select 1 from public.flyer_tombstones where city_id = target_city and slug = target_slug
  ) then raise exception 'slug_reserved' using errcode = '23505'; end if;

  if (nullif(fields ->> 'valid_from', '') is not null and fields ->> 'valid_from' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
    or (nullif(fields ->> 'valid_until', '') is not null and fields ->> 'valid_until' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') then
    raise exception 'invalid_publication_dates' using errcode = '22023';
  end if;
  start_day := nullif(fields ->> 'valid_from', '')::date;
  end_day := nullif(fields ->> 'valid_until', '')::date;
  source := coalesce(fields ->> 'validity_source', 'manual');
  if source not in ('ai', 'ocr', 'manual', 'default') then
    raise exception 'invalid_validity_source' using errcode = '22023';
  end if;
  if source in ('ai', 'ocr') then
    confidence := (fields ->> 'validity_confidence')::numeric;
    evidence := left(fields ->> 'validity_evidence', 180);
    if confidence is null or confidence < 0 or confidence > 1 then
      raise exception 'invalid_validity_source' using errcode = '22023';
    end if;
  end if;

  if current_flyer.status <> 'draft' and current_flyer.valid_until < now()
    and (
      operation in ('publish', 'schedule')
      or start_day is distinct from (current_flyer.valid_from at time zone 'America/Sao_Paulo')::date
      or end_day is distinct from (current_flyer.valid_until at time zone 'America/Sao_Paulo')::date
    ) then raise exception 'invalid_publication_dates' using errcode = '22023'; end if;

  if operation in ('publish', 'schedule') then
    if operation = 'publish' then start_day := coalesce(start_day, local_today); end if;
    if end_day is null and start_day is not null and not (limits ->> 'require_manual_dates')::boolean then
      end_day := start_day + least((limits ->> 'default_validity_days')::integer, (limits ->> 'max_validity_days')::integer) - 1;
      source := 'default';
      confidence := null;
      evidence := null;
    end if;
    if start_day is null or end_day is null or end_day < local_today
      or (operation = 'publish' and start_day > local_today)
      or (operation = 'schedule' and start_day <= local_today) then
      raise exception 'invalid_publication_dates' using errcode = '22023';
    end if;
    select coalesce(sum(page_count), 0) into total_pages from public.flyer_files where flyer_files.flyer_id = write_flyer.flyer_id;
    if total_pages not between 1 and (limits ->> 'max_pages')::integer then
      raise exception 'requires_valid_files' using errcode = '22023';
    end if;
    if (target_market.id is not null and not target_market.active) or not exists (
      select 1 from public.cities where id = target_city and active and deleted_at is null
    ) then raise exception 'inactive_market_or_city' using errcode = '22023'; end if;
  end if;

  if start_day > local_today + 60 or end_day - start_day not between 0 and (limits ->> 'max_validity_days')::integer - 1 then
    raise exception 'invalid_validity_range' using errcode = '22023';
  end if;

  target_status := case operation
    when 'publish' then 'published'
    when 'schedule' then 'scheduled'
    else coalesce(current_flyer.status, 'draft') end;
  starts := start_day::timestamp at time zone 'America/Sao_Paulo';
  ends := (end_day::timestamp + interval '23 hours 59 minutes 59 seconds') at time zone 'America/Sao_Paulo';

  if target_status in ('published', 'scheduled') and (starts is null or ends is null
    or (target_status = 'published' and starts > now())
    or ((operation <> 'save' or starts is distinct from current_flyer.valid_from or ends is distinct from current_flyer.valid_until)
      and ends < now())
    or (target_status = 'published' and operation = 'save' and current_flyer.valid_until < now()
      and (starts is distinct from current_flyer.valid_from or ends is distinct from current_flyer.valid_until))
  ) then raise exception 'invalid_publication_dates' using errcode = '22023'; end if;

  if flyer_id is null then
    insert into public.flyers (city_id, supermarket_id, category_id, title, slug, description,
      valid_from, valid_until, validity_source, validity_confidence, validity_evidence)
    values (target_city, target_market.id, target_category, target_title, target_slug, target_description,
      starts, ends, source, confidence, evidence)
    returning * into current_flyer;
  else
    update public.flyers set category_id = target_category, title = target_title, slug = target_slug,
      description = target_description, status = target_status, valid_from = starts, valid_until = ends,
      validity_source = source, validity_confidence = confidence, validity_evidence = evidence
    where id = flyer_id returning * into current_flyer;
  end if;
  return to_jsonb(current_flyer);
end;
$$;

create or replace function public.expired_flyer_batch(dry_run boolean, expired_only boolean)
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
    where (
      (f.purge_token is not null and (f.purge_claimed_at is null or f.purge_claimed_at < now() - interval '10 minutes'))
      or (f.purge_token is null and (
        f.deleted_at is not null
        or (f.status = 'draft' and f.updated_at < now() - make_interval(days => (limits ->> 'abandoned_draft_days')::int))
        or (f.status in ('published', 'scheduled', 'unpublished') and
          f.valid_until < now() - make_interval(hours => (limits ->> 'purge_grace_hours')::int))
      ))
    )
    and (not expired_only or (
      f.status in ('published', 'scheduled', 'unpublished')
      and f.valid_until < now() - make_interval(hours => (limits ->> 'purge_grace_hours')::int)
    ))
    order by coalesce(f.purge_claimed_at, f.valid_until, f.updated_at), f.id
    for update skip locked
    limit 12
  loop
    id := flyer.id;
    prefix := 'flyers/' || flyer.city_id || '/' || coalesce(flyer.supermarket_id::text, 'direto') || '/' || flyer.id || '/';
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
      starts_with(o.name, 'flyers/' || flyer.city_id || '/' || coalesce(flyer.supermarket_id::text, 'direto') || '/' || flyer.id || '/')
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
