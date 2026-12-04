begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into public.site_settings (setting_key, value)
values ('adsense', '{"enabled":true,"publisher_id":"pub-0000000000000001","interval":4,
  "placements":[{"position":"footer","enabled":true,"slot_id":"123","private":"hidden"}],"private":"hidden"}');
insert into public.advertisers (id, name, notes)
values ('80000000-0000-4000-8000-000000000001', 'Anunciante de teste', 'internal');
insert into public.ad_campaigns (id, advertiser_id, slot_id, name, destination_url, starts_at, ends_at, status, desktop_banner_path)
select ('81000000-0000-4000-8000-00000000000' || n)::uuid, '80000000-0000-4000-8000-000000000001',
  (select id from public.ad_slots where slot_key = 'sponsored-footer'),
  title, 'https://example.test/', now() + start_offset::interval, now() + end_offset::interval, state, 'private/banner.png'
from (values
  (1, 'Vigente', '-1 day', '1 day', 'active'),
  (2, 'Futura', '1 day', '2 day', 'active'),
  (3, 'Vencida', '-2 day', '-1 day', 'active'),
  (4, 'Pausada', '-1 day', '1 day', 'paused')
) as items(n, title, start_offset, end_offset, state);

set local role anon;
do $$
begin
  if (select array_agg(name) from public.public_ad_campaigns_v) is distinct from array['Vigente'] then
    raise exception 'Campaign availability was not enforced';
  end if;
  if public.public_adsense() is distinct from '{"enabled":true,"publisher_id":"pub-0000000000000001","interval":4,
    "placements":[{"position":"footer","enabled":true,"slot_id":"123"}]}'::jsonb then
    raise exception 'Public AdSense configuration leaked private data or dropped allowed fields';
  end if;
  if has_column_privilege('public.ad_campaigns', 'desktop_banner_path', 'SELECT')
    or has_column_privilege('public.ad_campaigns', 'destination_url', 'SELECT')
    or has_function_privilege('public.resolve_ad_campaign(uuid)', 'EXECUTE')
    or has_function_privilege('public.record_ad_click(uuid,text,text)', 'EXECUTE')
    or has_table_privilege('public.ad_clicks', 'INSERT') then
    raise exception 'An anonymous user could directly access private ad data or write event rows';
  end if;
end;
$$;
reset role;

set local role service_role;
do $$
begin
  if (select desktop_banner_path from public.resolve_ad_campaign('81000000-0000-4000-8000-000000000001')) is distinct from 'private/banner.png'
    or exists (select 1 from public.resolve_ad_campaign('81000000-0000-4000-8000-000000000003')) then
    raise exception 'Service media resolution bypassed the public view';
  end if;
  perform public.record_ad_click('81000000-0000-4000-8000-000000000001', repeat('a', 64), 'local');
  perform public.record_ad_click('81000000-0000-4000-8000-000000000001', repeat('a', 64), 'local');
  perform public.record_ad_click('81000000-0000-4000-8000-000000000003', repeat('b', 64), null);
  if (select count(*) from public.ad_clicks) <> 1 then
    raise exception 'Campaign metrics duplicated or accepted an unavailable campaign';
  end if;
end;
$$;
reset role;

do $$
begin
  if app_private.close_expired_campaigns() <> 1 or app_private.close_expired_campaigns() <> 0 then
    raise exception 'Scheduled expiry failed or was not idempotent';
  end if;
  if not exists (select 1 from public.ad_campaigns where name = 'Vencida' and status = 'ended')
    or not exists (select 1 from public.admin_logs where entity_table = 'ad_campaigns'
      and action = 'update' and after_data ->> 'status' = 'ended') then
    raise exception 'Expired campaign or audit entry was not updated';
  end if;
end;
$$;

select extensions.pass('campaign visibility, private assets, click deduplication and audited expiry');
select * from extensions.finish();
rollback;

