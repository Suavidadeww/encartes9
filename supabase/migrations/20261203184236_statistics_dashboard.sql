-- Consent-based anonymous statistics and private aggregates.
alter table public.page_views add column if not exists session_hash text;
alter table public.flyer_views add column if not exists session_hash text,
  add column if not exists stat_flyer_id uuid,
  add column if not exists supermarket_id uuid;
alter table public.daily_stats add column if not exists supermarket_id uuid;
alter table public.daily_stats drop constraint if exists daily_stats_event_type_check;
alter table public.daily_stats add constraint daily_stats_event_type_check
  check (event_type in ('visitor', 'page_view', 'flyer_view', 'ad_click', 'traffic_source'));

update public.flyer_views v set stat_flyer_id = f.id, supermarket_id = f.supermarket_id
from public.flyers f where f.id = v.flyer_id and (v.stat_flyer_id is null or v.supermarket_id is null);
update public.daily_stats d set supermarket_id = f.supermarket_id
from public.flyers f where d.entity_id = f.id and d.supermarket_id is null and d.event_type = 'flyer_view';

with unique_market_names as (
  select city_id,name,(array_agg(id order by id))[1] as id
  from public.supermarkets group by city_id,name having count(*)=1
)
update public.daily_stats d set supermarket_id=m.id from unique_market_names m
where d.event_type='flyer_view' and d.supermarket_id is null and d.city_id=m.city_id and d.supermarket_name=m.name;

create index if not exists page_views_session_path_time_idx on public.page_views (session_hash, path, created_at);
create index if not exists flyer_views_session_target_time_idx on public.flyer_views (session_hash, stat_flyer_id, created_at);
create index if not exists daily_stats_market_date_idx on public.daily_stats (supermarket_id, stat_date)
  where event_type = 'flyer_view';
create index if not exists daily_stats_campaign_idx on public.daily_stats (entity_id, stat_date)
  where event_type = 'ad_click';
create index if not exists admin_logs_purge_idx on public.admin_logs (entity_id)
  where entity_table = 'flyers' and action = 'auto_purge';

create table if not exists app_private.analytics_rate_budget (
  bucket_key text primary key,
  minute_at timestamptz not null,
  attempts integer not null
);
alter table app_private.analytics_rate_budget enable row level security;
create index if not exists analytics_rate_minute_idx on app_private.analytics_rate_budget (minute_at);
revoke all on app_private.analytics_rate_budget from public, anon, authenticated;

create table if not exists app_private.analytics_daily_sessions (
  stat_date date not null,
  session_hash text not null,
  primary key (stat_date, session_hash)
);
alter table app_private.analytics_daily_sessions enable row level security;
revoke all on app_private.analytics_daily_sessions from public, anon, authenticated;

create or replace function app_private.analytics_admit(bucket text, channel text, event_limit integer)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  minute_at timestamptz := date_trunc('minute', now());
  accepted integer;
begin
  if bucket is null or bucket !~ '^[a-f0-9]{64}$' then return false; end if;
  insert into app_private.analytics_rate_budget as budget (bucket_key, minute_at, attempts)
  values (channel || ':' || extract(epoch from minute_at)::bigint || ':' || bucket, minute_at, 1)
  on conflict (bucket_key) do update set attempts = budget.attempts + 1
  where budget.attempts < event_limit returning attempts into accepted;
  if not found then return false; end if;
  insert into app_private.analytics_rate_budget as budget (bucket_key, minute_at, attempts)
  values (channel || ':global:' || extract(epoch from minute_at)::bigint, minute_at, 1)
  on conflict (bucket_key) do update set attempts = budget.attempts + 1
  where budget.attempts < 3000 returning attempts into accepted;
  return found;
end;
$$;
revoke all on function app_private.analytics_admit(text,text,integer) from public, anon, authenticated;
grant execute on function app_private.analytics_admit(text,text,integer) to service_role;

create or replace function app_private.stats_aggregate_one()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  day date := (new.created_at at time zone 'America/Sao_Paulo')::date;
  kind text;
  dimension text;
  target uuid;
  city uuid;
  market uuid;
  title text;
  market_name text;
  added integer;
begin
  if tg_table_name = 'page_views' then
    kind := 'page_view';
    dimension := 'total';
    if new.session_hash is not null then
      insert into app_private.analytics_daily_sessions (stat_date, session_hash)
      values (day, new.session_hash) on conflict do nothing returning 1 into added;
      if added = 1 then
        insert into public.daily_stats (stat_date, event_type, dimension_key, total)
        values (day, 'visitor', 'total', 1)
        on conflict (stat_date, event_type, dimension_key) do update set total = public.daily_stats.total + 1;
      end if;
    end if;
    insert into public.daily_stats (stat_date,event_type,dimension_key,entity_label,total)
    values (day,'traffic_source','source:' || coalesce(new.source, new.referrer, 'direto'),
      coalesce(new.source, new.referrer, 'direto'),1)
    on conflict (stat_date, event_type, dimension_key) do update set total = public.daily_stats.total + 1;
  elsif tg_table_name = 'flyer_views' then
    target := coalesce(new.stat_flyer_id, new.flyer_id);
    if target is null then return null; end if;
    kind := 'flyer_view';
    dimension := 'flyer:' || target;
    city := new.city_id;
    market := new.supermarket_id;
    title := new.flyer_title;
    market_name := new.supermarket_name;
  else
    kind := 'ad_click';
    target := new.campaign_id;
    dimension := 'campaign:' || target;
    select name into title from public.ad_campaigns where id = target;
  end if;

  insert into public.daily_stats (stat_date,event_type,dimension_key,entity_id,city_id,supermarket_id,entity_label,supermarket_name,total)
  values (day,kind,dimension,target,city,market,title,market_name,1)
  on conflict (stat_date, event_type, dimension_key) do update
  set total = public.daily_stats.total + 1, entity_label = coalesce(excluded.entity_label, public.daily_stats.entity_label),
    supermarket_id = coalesce(excluded.supermarket_id, public.daily_stats.supermarket_id),
    supermarket_name = coalesce(excluded.supermarket_name, public.daily_stats.supermarket_name);
  return null;
end;
$$;
revoke all on function app_private.stats_aggregate_one() from public, anon, authenticated;

drop trigger if exists analytics_aggregate on public.page_views;
create trigger analytics_aggregate after insert on public.page_views
for each row execute function app_private.stats_aggregate_one();
drop trigger if exists analytics_aggregate on public.flyer_views;
create trigger analytics_aggregate after insert on public.flyer_views
for each row execute function app_private.stats_aggregate_one();
drop trigger if exists analytics_aggregate on public.ad_clicks;
create trigger analytics_aggregate after insert on public.ad_clicks
for each row execute function app_private.stats_aggregate_one();

create or replace function app_private.analytics_snapshot_flyer()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if new.flyer_id is not null and (new.stat_flyer_id is null or new.supermarket_id is null) then
    select f.id, f.supermarket_id into new.stat_flyer_id, new.supermarket_id
    from public.flyers f where f.id = new.flyer_id;
  end if;
  return new;
end;
$$;
revoke all on function app_private.analytics_snapshot_flyer() from public, anon, authenticated;
drop trigger if exists analytics_snapshot_flyer on public.flyer_views;
create trigger analytics_snapshot_flyer before insert on public.flyer_views
for each row execute function app_private.analytics_snapshot_flyer();

create or replace function public.write_public_stat(event_path text, flyer uuid, session_today text, session_yesterday text,
  session_lock text, bucket text, event_source text, referrer_host text)
returns text language plpgsql security invoker set search_path = ''
as $$
declare
  parts text[];
  city uuid;
  item record;
  moment timestamptz := now();
begin
  if session_today is null or session_yesterday is null or session_lock is null
    or session_today !~ '^[a-f0-9]{64}$' or session_yesterday !~ '^[a-f0-9]{64}$' or session_lock !~ '^[a-f0-9]{64}$'
    or event_path is null or char_length(event_path) > 320 then return 'ignored'; end if;

  if not app_private.analytics_admit(bucket, 'views', 90) then return 'limited'; end if;

  if event_path not in ('/', '/privacidade', '/termos', '/cookies', '/contato') then
    parts := regexp_match(event_path, '^/([a-z0-9]+(?:-[a-z0-9]+)*)(?:/(mercado|encarte)/([a-z0-9]+(?:-[a-z0-9]+)*))?$');
    if parts is null then return 'ignored'; end if;
    select id into city from public.cities where slug = parts[1] and active and deleted_at is null;
    if not found then return 'ignored'; end if;
    if parts[2] = 'mercado' and not exists (
      select 1 from public.public_supermarkets_v m where m.city_id = city and m.slug = parts[3]
    ) then return 'ignored'; end if;
    if parts[2] = 'encarte' then
      select f.id, f.title, f.supermarket_id, f.supermarket_name into item
      from public.public_flyers_v f where f.city_id = city and f.slug = parts[3];
      if not found or (flyer is not null and item.id <> flyer) then return 'ignored'; end if;
    end if;
  end if;
  if flyer is not null and (parts is null or parts[2] is distinct from 'encarte') then return 'ignored'; end if;

  -- Serialize checks per session across a local midnight boundary.
  perform pg_advisory_xact_lock(hashtextextended('stats:' || session_lock, 0));
  if flyer is null then
    if not exists (select 1 from public.page_views where session_hash = session_today
      and path = event_path and created_at >= moment - interval '30 minutes') then
      insert into public.page_views (city_id,path,source,referrer,dedup_key,session_hash)
      values (city,event_path,event_source,referrer_host,gen_random_uuid()::text,session_today);
    end if;
  elsif not exists (select 1 from public.flyer_views where session_hash in (session_today, session_yesterday)
    and stat_flyer_id = flyer and created_at >= moment - interval '30 minutes') then
    insert into public.flyer_views (flyer_id,stat_flyer_id,supermarket_id,city_id,flyer_title,supermarket_name,source,dedup_key,session_hash)
    values (flyer,flyer,item.supermarket_id,city,item.title,item.supermarket_name,
      coalesce(event_source,referrer_host),gen_random_uuid()::text,session_today);
  end if;
  return 'accepted';
end;
$$;
revoke all on function public.write_public_stat(text,uuid,text,text,text,text,text,text) from public, anon, authenticated;
grant execute on function public.write_public_stat(text,uuid,text,text,text,text,text,text) to service_role;

create or replace function public.record_limited_ad_click(target uuid,event_key text,event_source text,bucket text)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  if app_private.analytics_admit(bucket,'clicks',40) then
    perform public.record_ad_click(target,event_key,event_source);
  end if;
end;
$$;
revoke all on function public.record_limited_ad_click(uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.record_limited_ad_click(uuid,text,text,text) to service_role;


create or replace function app_private.reconcile_analytics(first_day date, last_day date)
returns void language sql set search_path = ''
as $$
  with bounds as (
    select first_day::timestamp at time zone 'America/Sao_Paulo' as opens,
      (last_day+1)::timestamp at time zone 'America/Sao_Paulo' as closes
  ), page_events as materialized (
    select (v.created_at at time zone 'America/Sao_Paulo')::date as day, v.session_hash,
      case when coalesce(v.source,v.referrer) ~ '^[a-z0-9][a-z0-9._-]{0,63}$'
        then coalesce(v.source,v.referrer) else 'direto' end as source
    from public.page_views v,bounds b where v.created_at >= b.opens and v.created_at < b.closes
  ), totals as (
    select day,'page_view' as kind,'total' as dimension,null::uuid as target,null::uuid as city,
      null::uuid as market,null::text as title,null::text as market_name,count(*) as total
    from page_events group by day
    union all
    select day,'visitor','total',null,null,null,null,null,count(distinct session_hash)
    from page_events where session_hash is not null group by day
    union all
    select day,'traffic_source','source:'||source,null,null,null,source,null,count(*)
    from page_events group by day,source
    union all
    select (v.created_at at time zone 'America/Sao_Paulo')::date,'flyer_view','flyer:'||v.stat_flyer_id,
      v.stat_flyer_id,v.city_id,v.supermarket_id,max(v.flyer_title),max(v.supermarket_name),count(*)
    from public.flyer_views v,bounds b
    where v.created_at >= b.opens and v.created_at < b.closes and v.stat_flyer_id is not null
    group by (v.created_at at time zone 'America/Sao_Paulo')::date,v.stat_flyer_id,v.city_id,v.supermarket_id
    union all
    select (v.created_at at time zone 'America/Sao_Paulo')::date,'ad_click','campaign:'||v.campaign_id,
      v.campaign_id,null,null,a.name,null,count(*)
    from public.ad_clicks v join public.ad_campaigns a on a.id=v.campaign_id cross join bounds b
    where v.created_at >= b.opens and v.created_at < b.closes
    group by (v.created_at at time zone 'America/Sao_Paulo')::date,v.campaign_id,a.name
  )
  insert into public.daily_stats(stat_date,event_type,dimension_key,entity_id,city_id,supermarket_id,entity_label,supermarket_name,total)
  select day,kind,dimension,target,city,market,title,market_name,total from totals
  order by day,case kind when 'visitor' then 1 when 'traffic_source' then 2 when 'page_view' then 3 else 4 end,dimension
  on conflict (stat_date,event_type,dimension_key) do update
  set total=greatest(public.daily_stats.total,excluded.total),
    supermarket_id=coalesce(public.daily_stats.supermarket_id,excluded.supermarket_id);
$$;
revoke all on function app_private.reconcile_analytics(date,date) from public, anon, authenticated;

insert into app_private.analytics_daily_sessions(stat_date,session_hash)
select (created_at at time zone 'America/Sao_Paulo')::date,session_hash
from public.page_views where session_hash is not null and created_at >= now()-interval '3 days'
on conflict do nothing;
select app_private.reconcile_analytics(date '2000-01-01',(now() at time zone 'America/Sao_Paulo')::date);

create or replace function app_private.maintain_analytics()
returns void language plpgsql set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  cutoff timestamptz := (today - interval '13 months') at time zone 'America/Sao_Paulo';
begin
  perform app_private.reconcile_analytics(today-2,today);
  -- All accepted events are aggregated in the same transaction as their insert.
  delete from public.page_views where id in (select id from public.page_views where created_at<cutoff order by created_at limit 50000);
  delete from public.flyer_views where id in (select id from public.flyer_views where created_at<cutoff order by created_at limit 50000);
  delete from public.ad_clicks where id in (select id from public.ad_clicks where created_at<cutoff order by created_at limit 50000);
  delete from app_private.analytics_daily_sessions where stat_date<today-2;
  delete from app_private.analytics_rate_budget where minute_at<now()-interval '2 hours';
end;
$$;
revoke all on function app_private.maintain_analytics() from public, anon, authenticated;

create or replace function public.campaign_click_total(target uuid)
returns bigint language sql stable security invoker set search_path = ''
as $$
  select coalesce((select sum(total) from public.daily_stats
    where entity_id=target and event_type='ad_click'),0)::bigint where (select app_private.is_owner());
$$;
revoke all on function public.campaign_click_total(uuid) from public, anon, authenticated;
grant execute on function public.campaign_click_total(uuid) to authenticated;

create or replace function public.market_view_report(target uuid)
returns integer language sql stable security invoker set search_path = ''
as $$
  select case when exists (
    select 1 from public.subscriptions s join public.plans p on p.id=s.plan_id
    where s.supermarket_id=target and s.status='active' and s.deleted_at is null
      and s.approved_at is not null and s.approved_by is not null and s.starts_at<=now()
      and (s.ends_at is null or s.ends_at>now()) and p.active and p.deleted_at is null
      and p.benefits -> 'view_report' = 'true'::jsonb
  ) then (select coalesce(sum(total),0)::integer from public.daily_stats where supermarket_id=target and event_type='flyer_view') end
  where (select app_private.is_owner());
$$;

create or replace function app_private.admin_dashboard()
returns jsonb language plpgsql stable security definer set search_path = ''
as $$
declare
  role_name text := app_private.active_admin_role();
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  result jsonb;
begin
  if role_name is null then raise insufficient_privilege; end if;
  select jsonb_build_object(
    'visitors', (select coalesce(sum(total),0) from public.daily_stats where stat_date=today and event_type='visitor'),
    'visits', (select coalesce(sum(total),0) from public.daily_stats where stat_date=today and event_type='page_view'),
    'views', (select coalesce(sum(total),0) from public.daily_stats where stat_date=today and event_type='flyer_view'),
    'published', (select count(*) from public.public_flyers_v),
    'scheduled', (select count(*) from public.flyers where status='scheduled' and deleted_at is null and valid_until>=now()),
    'expiring', (select count(*) from public.public_flyers_v where valid_until between now() and now()+interval '2 days'),
    'removed', (select count(distinct entity_id) from public.admin_logs where action='auto_purge' and entity_table='flyers'),
    'failed', (select count(*) from public.flyers where purge_failed_at is not null),
    'markets', (select count(*) from public.public_supermarkets_v),
    'flyer_due', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',title,'due',valid_until) order by valid_until,id),'[]')
      from (select id,title,valid_until from public.public_flyers_v
        where valid_until between now() and now()+interval '7 days' order by valid_until,id limit 8) f)
  ) into result;

  if role_name='owner' then
    result := result || jsonb_build_object(
      'advertisers', (select count(*) from public.advertisers where active and deleted_at is null),
      'campaigns', (select count(*) from public.public_ad_campaigns_v),
      'subscriptions', (select count(*) from public.subscriptions s join public.plans p on p.id=s.plan_id
        where s.status='active' and s.deleted_at is null and s.approved_at is not null and s.approved_by is not null
        and s.starts_at<=now() and (s.ends_at is null or s.ends_at>now()) and p.active and p.deleted_at is null),
      'revenue_cents', (select coalesce(sum(value_cents),0) from public.financial_records where status='paid' and deleted_at is null),
      'campaign_due', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'due',ends_at) order by ends_at,id),'[]')
        from (select id,name,ends_at from public.public_ad_campaigns_v
          where ends_at between now() and now()+interval '7 days' order by ends_at,id limit 8) c),
      'invoice_due', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'due',due_on) order by due_on,id),'[]')
        from (select f.id,due_on,coalesce(m.name,a.name,'Lançamento') as name
          from public.financial_records f left join public.supermarkets m on m.id=f.supermarket_id
          left join public.advertisers a on a.id=f.advertiser_id
          where f.deleted_at is null and f.status='pending' and due_on between today and today+7
          order by due_on,f.id limit 8) finance)
    );
  end if;
  return result;
end;
$$;
revoke all on function app_private.admin_dashboard() from public, anon, authenticated;
grant execute on function app_private.admin_dashboard() to authenticated;

create or replace function public.admin_dashboard()
returns jsonb language sql stable security invoker set search_path = ''
as $$ select app_private.admin_dashboard(); $$;
revoke all on function public.admin_dashboard() from public, anon, authenticated;
grant execute on function public.admin_dashboard() to authenticated;

create or replace function public.analytics_report(first_day date,last_day date,bin text)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare result jsonb;
begin
  if not (select app_private.is_owner()) then raise insufficient_privilege; end if;
  if first_day is null or last_day is null or last_day<first_day or last_day-first_day>365
    or bin is null or bin not in ('day','week','month') then raise invalid_parameter_value; end if;
  with data as materialized (
    select * from public.daily_stats where stat_date between first_day and last_day
  ), grouped as (
    select date_trunc(bin,stat_date::timestamp)::date as period,
      coalesce(sum(total) filter (where event_type='visitor'),0) as visitors,
      coalesce(sum(total) filter (where event_type='page_view'),0) as visits,
      coalesce(sum(total) filter (where event_type='flyer_view'),0) as views,
      coalesce(sum(total) filter (where event_type='ad_click'),0) as clicks
    from data group by 1
  ), timeline as (
    select period.start_at::date as period,
      coalesce(g.visitors,0) as visitors,coalesce(g.visits,0) as visits,
      coalesce(g.views,0) as views,coalesce(g.clicks,0) as clicks
    from generate_series(date_trunc(bin,first_day::timestamp),date_trunc(bin,last_day::timestamp),
      case bin when 'day' then interval '1 day' when 'week' then interval '1 week' else interval '1 month' end) period(start_at)
    left join grouped g on g.period=period.start_at::date
  ), flyers as (
    select coalesce(f.title,max(d.entity_label),'Encarte') as name, max(d.supermarket_name) as market, sum(d.total) as total
    from data d left join public.flyers f on f.id=d.entity_id
    where d.event_type='flyer_view' group by d.entity_id,f.title order by total desc,name,d.entity_id limit 20
  ), markets as (
    select coalesce(m.name,max(d.supermarket_name),'Supermercado') as name,
      max(c.name) as city,sum(d.total) as total
    from data d left join public.supermarkets m on m.id=d.supermarket_id left join public.cities c on c.id=d.city_id
    where d.event_type='flyer_view' group by coalesce(d.supermarket_id::text,d.city_id||':'||d.supermarket_name),m.name
    order by total desc,name,city limit 20
  ), campaigns as (
    select coalesce(a.name,max(d.entity_label),'Campanha') as name,sum(d.total) as total
    from data d left join public.ad_campaigns a on a.id=d.entity_id
    where d.event_type='ad_click' group by d.entity_id,a.name order by total desc,name,d.entity_id limit 20
  ), sources as (
    select entity_label as name,sum(total) as total from data where event_type='traffic_source' group by entity_label
    order by total desc,name limit 20
  )
  select jsonb_build_object(
    'total',jsonb_build_object('visitors',coalesce(sum(t.visitors),0),'visits',coalesce(sum(t.visits),0),
      'views',coalesce(sum(t.views),0),'clicks',coalesce(sum(t.clicks),0)),
    'series',coalesce(jsonb_agg(to_jsonb(t) order by t.period),'[]'),
    'flyers',(select coalesce(jsonb_agg(to_jsonb(f) order by total desc,name),'[]') from flyers f),
    'markets',(select coalesce(jsonb_agg(to_jsonb(m) order by total desc,name,city),'[]') from markets m),
    'campaigns',(select coalesce(jsonb_agg(to_jsonb(c) order by total desc,name),'[]') from campaigns c),
    'sources',(select coalesce(jsonb_agg(to_jsonb(s) order by total desc,name),'[]') from sources s)
  ) into result from timeline t;
  return result;
end;
$$;
revoke all on function public.analytics_report(date,date,text) from public, anon, authenticated;
grant execute on function public.analytics_report(date,date,text) to authenticated;

