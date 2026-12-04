begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into auth.users (id, email, email_confirmed_at) values
  ('90000000-0000-4000-8000-000000000001', 'owner-commercial@example.test', now()),
  ('90000000-0000-4000-8000-000000000002', 'editor-commercial@example.test', now());
insert into public.admin_users(user_id, role) values
  ('90000000-0000-4000-8000-000000000001', 'owner'),
  ('90000000-0000-4000-8000-000000000002', 'editor');
insert into public.cities(id,name,slug,state) values
  ('91000000-0000-4000-8000-000000000001','Cidade Comercial','cidade-comercial','PR');
insert into public.categories(id,name,slug) values
  ('92000000-0000-4000-8000-000000000001','Categoria Comercial','categoria-comercial');
insert into public.supermarkets(id,city_id,category_id,name,slug) values
  ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','Mercado A','mercado-a'),
  ('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001','Mercado B','mercado-b');
update public.plans set max_active_flyers = 1 where slug = 'gratuito';
update public.plans set max_active_flyers = 2, price_cents = 100, active = true where slug = 'destaque';

insert into public.flyers (supermarket_id,city_id,category_id,title,slug,status,valid_from,valid_until) values
  ('93000000-0000-4000-8000-000000000001','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001',
    'A','encarte-a','published',now() - interval '1 day',now() + interval '4 days'),
  ('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001',
    'B','encarte-b','published',now() - interval '30 minutes',now() + interval '3 days');
insert into public.flyer_views (flyer_id,city_id,flyer_title,supermarket_name,dedup_key)
select id,city_id,title,'Mercado A','commercial-test-view' from public.flyers where slug='encarte-a';
insert into public.advertisers (id,name) values ('94000000-0000-4000-8000-000000000001','Anunciante Comercial');
insert into public.ad_campaigns (id,supermarket_id,advertiser_id,slot_id,name,destination_url,starts_at,ends_at,status,desktop_banner_path)
values ('95000000-0000-4000-8000-000000000001','93000000-0000-4000-8000-000000000001','94000000-0000-4000-8000-000000000001',
  (select id from public.ad_slots where slot_key = 'sponsored-footer'),
  'Banner Comercial','https://example.test',now()-interval '1 day',now()+interval '4 days','active','private.png');

set local role authenticated;
select set_config('request.jwt.claim.sub','90000000-0000-4000-8000-000000000002',true);
do $$
begin
  begin
    perform public.write_subscription(null,null,'save','{}');
    raise exception 'An editor reached the subscription writer';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','90000000-0000-4000-8000-000000000001',true);
do $$
declare
  market constant uuid := '93000000-0000-4000-8000-000000000001';
  payload jsonb := jsonb_build_object('supermarket_id',market,'plan_id',(select id from public.plans where slug='destaque'),
    'starts_at',now()-interval '2 days','ends_at',now()+interval '2 days','commercial_text','Conheça a loja');
  contract uuid;
  other_contract uuid;
  current_version timestamptz;
begin
  if has_table_privilege('public.subscriptions','INSERT') or has_table_privilege('public.subscriptions','UPDATE') then
    raise exception 'The approval workflow can be bypassed';
  end if;
  contract := public.write_subscription(null,null,'save',payload);
  if public.public_market_commercial(market) is not null then raise exception 'A pending plan granted benefits'; end if;
  if exists (select 1 from public.public_ad_campaigns_v where name='Banner Comercial') then raise exception 'Pending subscriptions exposed a banner'; end if;
  select updated_at into current_version from public.subscriptions where id = contract;
  perform public.write_subscription(contract,current_version,'approve','{}');
  if (select approved_by from public.subscriptions where id=contract) is distinct from (select auth.uid())
    or public.owner_market_plan(market) is distinct from 'Destaque'
    or public.market_view_report(market) is distinct from 1
    or public.public_market_commercial(market)->>'commercial_text' is distinct from 'Conheça a loja'
    or not exists (select 1 from public.admin_logs where entity_table='subscriptions' and entity_id=contract
      and actor_id=(select auth.uid()) and after_data->>'status'='active') then
    raise exception 'Approved benefits or the owner audit are missing';
  end if;
  other_contract := public.write_subscription(null,null,'save',payload);
  select updated_at into current_version from public.subscriptions where id=other_contract;
  begin
    perform public.write_subscription(other_contract,current_version,'approve','{}');
    raise exception 'An overlapping subscription was approved';
  exception when exclusion_violation then null;
  end;
  insert into public.financial_records(subscription_id,value_cents,due_on,notes)
  values (contract,100,(now() at time zone 'America/Sao_Paulo')::date - 1,'manual');
  if not exists (select 1 from public.financial_records_v where supermarket_id=market and status='overdue') then
    raise exception 'Due status or subscription billing owner is incorrect';
  end if;
  begin
    insert into public.financial_records(subscription_id,supermarket_id,value_cents,due_on)
    values (contract,'93000000-0000-4000-8000-000000000002',1,current_date);
    raise exception 'A receipt can be attributed to a different supermarket';
  exception when invalid_parameter_value then null;
  end;
end;
$$;
reset role;

do $$
declare market constant uuid := '93000000-0000-4000-8000-000000000001';
begin
  if app_private.market_plan_limit(market,now()+interval '3 days') <> 1 then
    raise exception 'The paid quota survived its subscription';
  end if;
  insert into public.flyers (supermarket_id,city_id,category_id,title,slug,status,valid_from,valid_until)
  values (market,'91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001',
    'Segundo','segundo','published',now()-interval '2 minutes',now()+interval '1 day');
  begin
    update public.flyers set valid_until=now()+interval '3 days' where slug='segundo';
    raise exception 'A flyer exceeded the fallback quota after expiry';
  exception when sqlstate 'P9001' then null;
  end;
  begin
    insert into public.flyers (supermarket_id,city_id,category_id,title,slug,status,valid_from,valid_until)
    values (market,'91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001',
      'Terceiro','terceiro','scheduled',now()+interval '1 hour',now()+interval '2 hours');
    raise exception 'The scheduled flyer was accepted beyond the quota';
  exception when sqlstate 'P9001' then null;
  end;
  update public.plans set max_active_flyers=3 where slug='destaque';
  insert into public.flyers (supermarket_id,city_id,category_id,title,slug,status,valid_from,valid_until)
  values (market,'91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001',
    'Reserva A','reserva-a','scheduled',now()-interval '1 minute',now()+interval '3 hours');
  update public.plans set max_active_flyers=2 where slug='destaque';
  update public.flyers set status='unpublished' where slug='encarte-b';
  insert into public.flyers (supermarket_id,city_id,category_id,title,slug,status,valid_from,valid_until)
  values ('93000000-0000-4000-8000-000000000002','91000000-0000-4000-8000-000000000001','92000000-0000-4000-8000-000000000001',
    'Reserva B','reserva-b','scheduled',now()-interval '1 minute',now()+interval '3 hours');
  perform app_private.publish_due_flyers();
  if (select status from public.flyers where slug='reserva-a') is distinct from 'scheduled'
    or (select status from public.flyers where slug='reserva-b') is distinct from 'published' then
    raise exception 'A quota-blocked reservation interrupted the rest of the publishing run';
  end if;
end;
$$;

set local role anon;
do $$
begin
  if (select supermarket_slug from public.flyer_catalog_page('cidade-comercial') limit 1) is distinct from 'mercado-a'
    or not exists (select 1 from public.public_ad_campaigns_v where name='Banner Comercial') then
    raise exception 'Approved home priority or linked banner was not applied';
  end if;
  if has_table_privilege('public.financial_records_v','SELECT') or has_function_privilege('public.write_subscription(uuid,timestamptz,text,jsonb)','EXECUTE')
    or has_function_privilege('public.market_view_report(uuid)','EXECUTE') then
    raise exception 'A private commercial capability is exposed anonymously';
  end if;
end;
$$;
reset role;

select extensions.pass('owner approval, commercial visibility, reserved flyer limits, financial ownership and privacy');
select * from extensions.finish();
rollback;

