-- Keep original files private, and commit validated metadata as one transaction.
alter table public.flyers
  add column if not exists purge_claimed_at timestamptz,
  add column if not exists purge_token uuid;

create table if not exists public.flyer_upload_batches (
  id uuid primary key default gen_random_uuid(),
  flyer_id uuid not null references public.flyers(id) on delete cascade,
  actor_id uuid not null,
  expected_version timestamptz not null,
  manifest jsonb not null,
  thumbnail_file_id uuid,
  created_at timestamptz not null default now(),
  committed_at timestamptz
);
alter table public.flyer_upload_batches enable row level security;
revoke all on public.flyer_upload_batches from public, anon, authenticated;
grant select, insert, update, delete on public.flyer_upload_batches to service_role;
create index if not exists flyer_upload_batches_flyer_idx on public.flyer_upload_batches(flyer_id);

revoke insert, update on public.flyers from authenticated;
grant update (title, description) on public.flyers to authenticated;
revoke insert, update on public.flyer_files from authenticated;

create or replace function app_private.flyer_limits()
returns jsonb
language sql stable security definer
set search_path = ''
as $$
  select jsonb_object_agg(l.name,
    case when l.default_value is null then null
      when jsonb_typeof(s.value) = 'number' then
        greatest(l.minimum, least(l.maximum, trunc((s.value #>> '{}')::numeric)))
      else l.default_value end)
  || jsonb_build_object(
    'require_manual_dates', coalesce((
      select value = 'true'::jsonb from public.site_settings where setting_key = 'require_manual_dates'
    ), false),
    'purge_dry_run', coalesce((
      select value = 'true'::jsonb from public.site_settings where setting_key = 'purge_dry_run'
    ), false)
  )
  from (values
    ('image_mb', 15, 1, 50), ('pdf_mb', 50, 1, 50),
    ('max_pages', 40, 1, 100), ('max_validity_days', 45, 1, 180),
    ('default_validity_days', 7, 1, 45), ('purge_grace_hours', 0, 0, 168),
    ('abandoned_draft_days', 30, 1, 180)
  ) as l(name, default_value, minimum, maximum)
  left join public.site_settings s on s.setting_key = l.name;
$$;
revoke all on function app_private.flyer_limits() from public, anon, authenticated;
grant execute on function app_private.flyer_limits() to authenticated, service_role;

create or replace function public.flyer_limits()
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select case when (select app_private.is_admin()) then app_private.flyer_limits() else null end;
$$;
revoke all on function public.flyer_limits() from public, anon, authenticated;
grant execute on function public.flyer_limits() to authenticated;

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

  select * into target_market from public.supermarkets
  where id = (fields ->> 'supermarket_id')::uuid
    and (deleted_at is null or id = current_flyer.supermarket_id);
  if not found or (flyer_id is not null and target_market.id <> current_flyer.supermarket_id) then
    raise exception 'invalid_supermarket' using errcode = '22023';
  end if;

  target_category := (fields ->> 'category_id')::uuid;
  if not exists (
    select 1 from public.categories where id = target_category
      and (deleted_at is null or id = current_flyer.category_id)
  ) then raise exception 'invalid_category' using errcode = '22023'; end if;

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
    select 1 from public.flyer_tombstones where city_id = target_market.city_id and slug = target_slug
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
    if not target_market.active or not exists (
      select 1 from public.cities where id = target_market.city_id and active and deleted_at is null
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
    values (target_market.city_id, target_market.id, target_category, target_title, target_slug, target_description,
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
revoke all on function app_private.write_flyer(uuid, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function app_private.write_flyer(uuid, timestamptz, text, jsonb) to authenticated;

create or replace function public.write_flyer(flyer_id uuid, expected_version timestamptz, operation text, fields jsonb)
returns jsonb language sql security invoker set search_path = ''
as $$ select app_private.write_flyer(flyer_id, expected_version, operation, fields); $$;
revoke all on function public.write_flyer(uuid, timestamptz, text, jsonb) from public, anon, authenticated;
grant execute on function public.write_flyer(uuid, timestamptz, text, jsonb) to authenticated;

create or replace function app_private.reorder_flyer_files(target uuid, version timestamptz, ordered_ids uuid[])
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select app_private.is_admin()) then raise insufficient_privilege; end if;
  perform 1 from public.flyers where id = target and updated_at = version and deleted_at is null and purge_token is null for update;
  if not found then raise exception 'flyer_changed' using errcode = '40001'; end if;
  if cardinality(ordered_ids) <> (select count(*) from public.flyer_files where flyer_id = target)
    or cardinality(ordered_ids) <> (select count(*) from public.flyer_files where flyer_id = target and id = any(ordered_ids)) then
    raise exception 'invalid_file_order' using errcode = '22023';
  end if;
  set constraints public.flyer_files_flyer_id_sort_order_key deferred;
  update public.flyer_files file set sort_order = item.position - 1
  from unnest(ordered_ids) with ordinality as item(id, position)
  where file.flyer_id = target and file.id = item.id and file.sort_order <> item.position - 1;
  update public.flyers set updated_at = now() where id = target;
end;
$$;
revoke all on function app_private.reorder_flyer_files(uuid, timestamptz, uuid[]) from public, anon, authenticated;
grant execute on function app_private.reorder_flyer_files(uuid, timestamptz, uuid[]) to authenticated;
create or replace function public.reorder_flyer_files(target uuid, version timestamptz, ordered_ids uuid[])
returns void language sql security invoker set search_path = ''
as $$ select app_private.reorder_flyer_files(target, version, ordered_ids); $$;
revoke all on function public.reorder_flyer_files(uuid, timestamptz, uuid[]) from public, anon, authenticated;
grant execute on function public.reorder_flyer_files(uuid, timestamptz, uuid[]) to authenticated;

create or replace function public.commit_flyer_upload(batch_id uuid, actor uuid, files jsonb)
returns boolean language plpgsql security invoker set search_path = ''
as $$
declare
  batch public.flyer_upload_batches;
  flyer public.flyers;
  pages bigint;
  prior_claim text := current_setting('request.jwt.claim.sub', true);
begin
  select * into batch from public.flyer_upload_batches where id = batch_id and actor_id = actor for update;
  if not found or batch.created_at < now() - interval '2 hours' or not exists (
    select 1 from public.admin_users where user_id = actor and active
  ) then raise exception 'upload_expired' using errcode = '22023'; end if;
  if batch.committed_at is not null then return true; end if;
  select * into flyer from public.flyers
  where id = batch.flyer_id and updated_at = batch.expected_version and deleted_at is null and purge_token is null for update;
  if not found then raise exception 'flyer_changed' using errcode = '40001'; end if;
  perform set_config('request.jwt.claim.sub', actor::text, true);
  if batch.thumbnail_file_id is not null then
    update public.flyer_files set thumb_paths = thumb_paths || (files -> 0 -> 'thumb_paths')
    where id = batch.thumbnail_file_id and flyer_id = flyer.id;
    if not found then raise exception 'flyer_changed' using errcode = '40001'; end if;
  else
    select sum((value ->> 'page_count')::integer) into pages from jsonb_array_elements(files);
    if pages is null or pages not between 1 and (app_private.flyer_limits() ->> 'max_pages')::integer then
      raise exception 'page_limit' using errcode = '22023';
    end if;
    delete from public.flyer_files where flyer_id = flyer.id;
    insert into public.flyer_files (id, flyer_id, storage_path, mime_type, size_bytes, width, height, page_count, sort_order, thumb_paths)
    select (value ->> 'id')::uuid, flyer.id, value ->> 'storage_path', value ->> 'mime_type',
      (value ->> 'size_bytes')::bigint, (value ->> 'width')::int, (value ->> 'height')::int,
      (value ->> 'page_count')::int, position - 1, value -> 'thumb_paths'
    from jsonb_array_elements(files) with ordinality as item(value, position);
  end if;
  update public.flyers set updated_at = now() where id = flyer.id;
  update public.flyer_upload_batches set committed_at = now() where id = batch.id;
  perform set_config('request.jwt.claim.sub', coalesce(prior_claim, ''), true);
  return true;
end;
$$;
revoke all on function public.commit_flyer_upload(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.commit_flyer_upload(uuid, uuid, jsonb) to service_role;

