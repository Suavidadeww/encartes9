-- Publish thumbnail availability and catalog metadata while keeping every Storage path private.
alter table public.flyer_files
  add column if not exists thumbnail_480 boolean generated always as (
    coalesce(jsonb_typeof(thumb_paths -> '480') = 'string', false)
  ) stored,
  add column if not exists thumbnail_960 boolean generated always as (
    coalesce(jsonb_typeof(thumb_paths -> '960') = 'string', false)
  ) stored;

grant select (thumbnail_480, thumbnail_960) on public.flyer_files to anon;
grant usage on schema extensions to anon;
grant execute on function app_private.normalize_search(text) to anon;

create or replace view public.public_flyer_page_assets_v with (security_invoker = true) as
select file.id, file.flyer_id, file.mime_type, file.width, file.height, file.page_count, file.sort_order,
  file.thumbnail_480, file.thumbnail_960
from public.flyer_files file
join public.public_flyers_v flyer on flyer.id = file.flyer_id;
revoke all on public.public_flyer_page_assets_v from public, anon, authenticated;
grant select on public.public_flyer_page_assets_v to anon, service_role;

create or replace function public.flyer_catalog_page(
  target_city text, search_term text default '', target_category text default '',
  target_market text default '', page_offset int default 0
)
returns table (
  id uuid, slug text, title text, valid_until timestamptz, city_slug text,
  supermarket_slug text, supermarket_name text, category_name text, page_count int,
  cover_id uuid, cover_mime_type text, cover_width int, cover_height int, thumbnail_480 boolean, thumbnail_960 boolean
)
language sql stable security invoker set search_path = ''
as $$
  with selected as materialized (
    select flyer.*, category.name as label
    from public.public_flyers_v flyer
    left join public.categories category
      on category.id = flyer.category_id and category.active and category.deleted_at is null
    where flyer.city_slug = target_city
      and (coalesce(target_category, '') = '' or category.slug = target_category)
      and (coalesce(target_market, '') = '' or flyer.supermarket_slug = target_market)
      and (coalesce(btrim(search_term), '') = '' or flyer.supermarket_search_name like
        '%' || replace(replace(replace(
          app_private.normalize_search(left(btrim(search_term), 120)),
          chr(92), chr(92) || chr(92)), '%', chr(92) || '%'), '_', chr(92) || '_') || '%'
      )
    order by flyer.valid_from desc, flyer.id
    limit 13 offset greatest(0, least(12000, coalesce(page_offset, 0)))
  )
  select selected.id, selected.slug, selected.title, selected.valid_until, selected.city_slug,
    selected.supermarket_slug, selected.supermarket_name, selected.label, coalesce(files.pages, 0)::int,
    cover.id, cover.mime_type, cover.width, cover.height, cover.thumbnail_480, cover.thumbnail_960
  from selected
  left join lateral (
    select (array_agg(file.id order by file.sort_order, file.id))[1] as cover_id, sum(file.page_count) as pages
    from public.flyer_files file where file.flyer_id = selected.id
  ) files on true
  left join public.flyer_files cover on cover.id = files.cover_id
  order by selected.valid_from desc, selected.id;
$$;
revoke all on function public.flyer_catalog_page(text, text, text, text, int) from public, anon, authenticated;
grant execute on function public.flyer_catalog_page(text, text, text, text, int) to anon, service_role;

-- Only the media Edge Function may resolve private object paths. Every request checks current visibility.
create or replace function public.resolve_flyer_media(target_file uuid, asset_variant text)
returns table (storage_path text, mime_type text)
language sql stable security invoker set search_path = ''
as $$
  select
    case asset_variant when 'original' then file.storage_path
      when '480' then file.thumb_paths ->> '480' when '960' then file.thumb_paths ->> '960' end,
    case when asset_variant = 'original' then file.mime_type else 'image/webp' end
  from public.flyer_files file
  join public.public_flyers_v flyer on flyer.id = file.flyer_id
  where file.id = target_file and asset_variant in ('original', '480', '960');
$$;
revoke all on function public.resolve_flyer_media(uuid, text) from public, anon, authenticated;
grant execute on function public.resolve_flyer_media(uuid, text) to service_role;

create or replace function app_private.public_contact_email()
returns text language sql stable security definer set search_path = ''
as $$
  select value #>> '{}' from public.site_settings
  where setting_key = 'public_contact_email' and jsonb_typeof(value) = 'string'
    and length(value #>> '{}') <= 254
    and value #>> '{}' ~ '^[A-Za-z0-9._+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}$';
$$;
revoke all on function app_private.public_contact_email() from public, anon, authenticated;
grant execute on function app_private.public_contact_email() to anon, service_role;
create or replace function public.public_contact_email()
returns text language sql stable security invoker set search_path = ''
as $$ select app_private.public_contact_email(); $$;
revoke all on function public.public_contact_email() from public, anon, authenticated;
grant execute on function public.public_contact_email() to anon, service_role;
