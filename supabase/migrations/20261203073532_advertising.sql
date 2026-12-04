insert into public.ad_slots (slot_key, kind, position, enabled)
values ('sponsored-after-categories', 'sponsored', 'after_categories', true),
       ('sponsored-between-flyers', 'sponsored', 'between_flyers', true),
       ('sponsored-footer', 'sponsored', 'footer', true)
on conflict (slot_key) do nothing;

create or replace function public.public_adsense()
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', value -> 'enabled',
    'publisher_id', value -> 'publisher_id',
    'interval', value -> 'interval',
    'placements', (
      select jsonb_agg(jsonb_build_object(
        'position', entry -> 'position',
        'enabled', entry -> 'enabled',
        'slot_id', entry -> 'slot_id'
      ))
      from jsonb_array_elements(case when jsonb_typeof(value -> 'placements') = 'array'
        then value -> 'placements' else '[]'::jsonb end) as item(entry)
      where entry ->> 'position' in ('after_categories', 'between_flyers', 'footer')
    )
  )
  from public.site_settings where setting_key = 'adsense';
$$;
revoke all on function public.public_adsense() from public, anon, authenticated;
grant execute on function public.public_adsense() to anon, authenticated, service_role;

create or replace view public.public_ad_campaigns_v with (security_invoker = true) as
select a.id, a.name, a.starts_at, a.ends_at, s.slot_key, s.position
from public.ad_campaigns a
join public.advertisers advertiser on advertiser.id = a.advertiser_id
join public.ad_slots s on s.id = a.slot_id
where a.status = 'active' and a.deleted_at is null and a.starts_at <= now() and a.ends_at >= now()
  and advertiser.active and advertiser.deleted_at is null
  and s.kind = 'sponsored' and s.enabled and s.deleted_at is null;

create or replace function public.resolve_ad_campaign(target uuid)
returns table (destination_url text, mobile_banner_path text, desktop_banner_path text)
language sql stable security invoker set search_path = ''
as $$
  select a.destination_url, a.mobile_banner_path, a.desktop_banner_path
  from public.ad_campaigns a
  join public.public_ad_campaigns_v visible using (id)
  where a.id = target;
$$;
revoke all on function public.resolve_ad_campaign(uuid) from public, anon, authenticated;
grant execute on function public.resolve_ad_campaign(uuid) to service_role;

create or replace function public.record_ad_click(target uuid, event_key text, event_source text)
returns void language sql security invoker set search_path = ''
as $$
  insert into public.ad_clicks(campaign_id, dedup_key, source)
  select id, event_key, event_source from public.public_ad_campaigns_v
  where id = target and event_key ~ '^[a-f0-9]{64}$'
  on conflict (dedup_key) do nothing;
$$;
revoke all on function public.record_ad_click(uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_ad_click(uuid, text, text) to service_role;

create or replace function app_private.close_expired_campaigns()
returns integer language sql set search_path = ''
as $$
  with changed as (
    update public.ad_campaigns set status = 'ended'
    where status in ('active', 'paused') and ends_at < now() and deleted_at is null
    returning id
  )
  select count(*)::integer from changed;
$$;
revoke all on function app_private.close_expired_campaigns() from public, anon, authenticated;

