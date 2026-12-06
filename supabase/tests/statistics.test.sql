begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into auth.users (id,email,email_confirmed_at) values
  ('a0000000-0000-4000-8000-000000000001','stats-owner@example.test',now()),
  ('a0000000-0000-4000-8000-000000000002','stats-editor@example.test',now());
insert into public.admin_users (user_id,role) values
  ('a0000000-0000-4000-8000-000000000001','owner'),
  ('a0000000-0000-4000-8000-000000000002','editor');
insert into public.cities(id,name,slug,state) values
  ('a1000000-0000-4000-8000-000000000001','Castro','castro','PR');
insert into public.categories(id,name,slug) values
  ('a2000000-0000-4000-8000-000000000001','Teste Estatísticas','teste-estatisticas');
insert into public.supermarkets(id,city_id,category_id,name,slug) values
  ('a3000000-0000-4000-8000-000000000001','a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','Mercado Local','mercado-local');
insert into public.flyers(id,supermarket_id,city_id,category_id,title,slug,status,valid_from,valid_until) values
  ('a4000000-0000-4000-8000-000000000001','a3000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','Feira Local','feira-local','published',now()-interval '1 day',now()+interval '1 day'),
  ('a4000000-0000-4000-8000-000000000002','a3000000-0000-4000-8000-000000000001',
    'a1000000-0000-4000-8000-000000000001','a2000000-0000-4000-8000-000000000001','Feira Encerrada','feira-encerrada','published',now()-interval '2 days',now()-interval '1 day');
insert into public.advertisers(id,name) values ('a5000000-0000-4000-8000-000000000001','Patrocinador Local');
insert into public.ad_campaigns(id,advertiser_id,slot_id,name,destination_url,starts_at,ends_at,status) values
  ('a6000000-0000-4000-8000-000000000001','a5000000-0000-4000-8000-000000000001',
   (select id from public.ad_slots where slot_key='sponsored-footer'),'Banner Local','https://example.test',now()-interval '1 day',now()+interval '2 days','active');
insert into public.financial_records(supermarket_id,value_cents,due_on,received_on,status) values
  ('a3000000-0000-4000-8000-000000000001',15000,current_date,current_date,'paid');
insert into public.financial_records(advertiser_id,value_cents,due_on) values
  ('a5000000-0000-4000-8000-000000000001',20000,(now() at time zone 'America/Sao_Paulo')::date+1);

set local role service_role;
do $$
declare
  active_flyer constant uuid := 'a4000000-0000-4000-8000-000000000001';
  campaign constant uuid := 'a6000000-0000-4000-8000-000000000001';
  current_session constant text := repeat('a',64);
  previous_session constant text := repeat('b',64);
  session_lock constant text := repeat('c',64);
  budget constant text := repeat('d',64);
  path constant text := '/castro/encarte/feira-local';
begin
  if public.write_public_stat(path,null,current_session,previous_session,session_lock,budget,'whatsapp',null) <> 'accepted' then
    raise exception 'Valid page was not accepted';
  end if;
  perform public.write_public_stat(path,null,current_session,previous_session,session_lock,budget,'whatsapp',null);
  perform public.write_public_stat('/castro',null,current_session,previous_session,session_lock,budget,null,'rede.test');
  perform public.write_public_stat(path,active_flyer,current_session,previous_session,session_lock,budget,'whatsapp',null);
  perform public.write_public_stat(path,active_flyer,repeat('e',64),current_session,session_lock,budget,'whatsapp',null);
  perform public.write_public_stat('/castro/encarte/feira-encerrada','a4000000-0000-4000-8000-000000000002',
    current_session,previous_session,session_lock,budget,'whatsapp',null);
  perform public.write_public_stat('/castro/mercado/inexistente',null,current_session,previous_session,session_lock,budget,null,null);
  if (select count(*) from public.page_views) <> 2 or (select count(*) from public.flyer_views) <> 1 then
    raise exception 'Duplicate or invalid navigation stored statistics';
  end if;

  update public.flyer_views set created_at=now()-interval '31 minutes' where flyer_id=active_flyer;
  perform public.write_public_stat(path,active_flyer,current_session,previous_session,session_lock,budget,'whatsapp',null);
  if (select count(*) from public.flyer_views) <> 2 then
    raise exception 'Valid new view after the sliding window was lost';
  end if;

  -- Restore the original date bucket before checking the aggregate totals.
  update public.flyer_views set created_at=now()
  where flyer_id=active_flyer and created_at=now()-interval '31 minutes';

  perform public.record_limited_ad_click(campaign, repeat('f',64), 'newsletter', budget);
  perform public.record_limited_ad_click(campaign, repeat('f',64), 'newsletter', budget);
  if (select count(*) from public.ad_clicks) <> 1 then raise exception 'Duplicate ad click was counted'; end if;
  for i in 1..90 loop
    perform public.write_public_stat('/castro',null,current_session,previous_session,session_lock,budget,null,null);
  end loop;
  if public.write_public_stat('/castro',null,current_session,previous_session,session_lock,budget,null,null) <> 'limited' then
    raise exception 'The edge quota did not close';
  end if;
end;
$$;
reset role;

-- Raw retention and flyer deletion retain aggregate totals and the label snapshot.
insert into public.ad_clicks(campaign_id,dedup_key,created_at) values
  ('a6000000-0000-4000-8000-000000000001','old-click',now()-interval '14 months');
delete from public.flyers where id='a4000000-0000-4000-8000-000000000001';
select app_private.maintain_analytics();
select app_private.maintain_analytics();

set local role authenticated;
select set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000001',true);
do $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  report jsonb := public.analytics_report(today-1,today,'day');
  panel jsonb := public.admin_dashboard();
begin
  if report#>>'{total,visitors}' is distinct from '1' or report#>>'{total,visits}' is distinct from '2'
    or report#>>'{total,views}' is distinct from '2' or report#>>'{total,clicks}' is distinct from '1'
    or report#>>'{flyers,0,name}' is distinct from 'Feira Local' or report#>>'{markets,0,name}' is distinct from 'Mercado Local'
    or report#>>'{campaigns,0,name}' is distinct from 'Banner Local' or jsonb_array_length(report->'series') <> 2 then
    raise exception 'Aggregated reporting was inconsistent: %',report;
  end if;
  if public.campaign_click_total('a6000000-0000-4000-8000-000000000001') <> 2
    or exists (select 1 from public.ad_clicks where dedup_key='old-click') then
    raise exception 'Retention lost historical metrics or kept unneeded raw rows';
  end if;
  if panel->>'revenue_cents' is distinct from '15000' or panel#>>'{invoice_due,0,name}' is distinct from 'Patrocinador Local'
    or panel#>>'{campaign_due,0,name}' is distinct from 'Banner Local' then
    raise exception 'Dashboard omitted operational or financial values';
  end if;
end;
$$;
select set_config('request.jwt.claim.sub','a0000000-0000-4000-8000-000000000002',true);
do $$
begin
  if public.admin_dashboard() ? 'revenue_cents' or public.admin_dashboard() ? 'campaign_due' then
    raise exception 'Financial data was sent to an editor';
  end if;
  begin
    perform public.analytics_report(current_date,current_date,'day');
    raise exception 'An editor could access private reports';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;

set local role anon;
do $$
begin
  if has_function_privilege('public.admin_dashboard()','EXECUTE')
    or has_function_privilege('public.write_public_stat(text,uuid,text,text,text,text,text,text)','EXECUTE')
    or has_table_privilege('public.daily_stats','SELECT') then
    raise exception 'A raw or private statistics surface was exposed';
  end if;
end;
$$;
reset role;

select extensions.pass('rolling deduplication, rate limits, durable aggregates and audience visibility');
select * from extensions.finish();
rollback;

