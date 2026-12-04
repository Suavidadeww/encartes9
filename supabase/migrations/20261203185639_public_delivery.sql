-- Resolve media and its deadline from the same live catalog row.
create or replace function public.resolve_flyer_media_lease(target_file uuid, asset_variant text)
returns table (storage_path text, mime_type text, valid_until timestamptz)
language sql stable security invoker set search_path = ''
as $$
  select
    case asset_variant when 'original' then f.storage_path when '480' then f.thumb_paths ->> '480'
      when '960' then f.thumb_paths ->> '960' end,
    case when asset_variant = 'original' then f.mime_type else 'image/webp' end,
    live.valid_until
  from public.flyer_files f
  join public.public_flyers_v live on live.id=f.flyer_id
  where f.id=target_file and asset_variant in ('original','480','960');
$$;
revoke all on function public.resolve_flyer_media_lease(uuid,text) from public, anon, authenticated;
grant execute on function public.resolve_flyer_media_lease(uuid,text) to service_role;

create or replace function app_private.flyer_tombstone_market(target_city text,target_slug text)
returns text language sql stable security definer set search_path = ''
as $$
  select m.slug
  from public.flyer_tombstones t join public.public_supermarkets_v m on m.id=t.supermarket_id and m.city_id=t.city_id
  where m.city_slug=target_city and t.slug=target_slug limit 1;
$$;
revoke all on function app_private.flyer_tombstone_market(text,text) from public, anon, authenticated;
grant execute on function app_private.flyer_tombstone_market(text,text) to anon, service_role;

create or replace function public.flyer_tombstone_market(target_city text,target_slug text)
returns text language sql stable security invoker set search_path = ''
as $$ select app_private.flyer_tombstone_market(target_city,target_slug); $$;
revoke all on function public.flyer_tombstone_market(text,text) from public, anon, authenticated;
grant execute on function public.flyer_tombstone_market(text,text) to anon, service_role;

