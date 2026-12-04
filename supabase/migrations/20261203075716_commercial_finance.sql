-- Commercial approvals, server-side publication limits and private manual finance.
insert into public.plans (name, slug, price_cents, max_active_flyers, benefits, active)
values ('Gratuito', 'gratuito', 0, 5, '{}', true),
       ('Essencial', 'essencial', 0, 10, '{"commercial_page":true,"view_report":true}', false),
       ('Destaque', 'destaque', 0, 20, '{"commercial_page":true,"home_featured":true,"market_banner":true,"view_report":true}', false)
on conflict (slug) do nothing;

alter table public.subscriptions add column if not exists commercial_text text check (char_length(commercial_text) <= 2000);
alter table public.ad_campaigns add column if not exists supermarket_id uuid references public.supermarkets(id) on delete restrict;

create index if not exists approved_subscriptions_period_idx on public.subscriptions (supermarket_id, starts_at, ends_at)
  where status = 'active' and deleted_at is null and approved_at is not null and approved_by is not null;
create index if not exists flyer_plan_quota_idx on public.flyers (supermarket_id, valid_until, valid_from)
  where status in ('scheduled', 'published') and deleted_at is null;
create index if not exists financial_report_order_idx on public.financial_records (due_on desc, id)
  where deleted_at is null;

create or replace function app_private.approved_subscription(market uuid, instant timestamptz)
returns public.subscriptions language sql stable set search_path = ''
as $$
  select s.* from public.subscriptions s join public.plans p on p.id = s.plan_id
  where s.supermarket_id = market and s.status = 'active' and s.deleted_at is null
    and s.approved_at is not null and s.approved_by is not null
    and s.starts_at <= instant and (s.ends_at is null or s.ends_at > instant)
    and p.active and p.deleted_at is null
  order by s.starts_at desc, s.id limit 1;
$$;
revoke all on function app_private.approved_subscription(uuid,timestamptz) from public, anon, authenticated;

create or replace function app_private.market_plan_limit(market uuid, instant timestamptz)
returns integer language plpgsql stable set search_path = ''
as $$
declare quota integer;
begin
  select p.max_active_flyers into quota from public.plans p
  where p.id = (app_private.approved_subscription(market, instant)).plan_id;
  if found then return quota; end if;
  select max_active_flyers into quota from public.plans where slug = 'gratuito' and active and deleted_at is null;
  if found then return quota; end if;
  return 5;
end;
$$;
revoke all on function app_private.market_plan_limit(uuid,timestamptz) from public, anon, authenticated;

create or replace function app_private.write_subscription(target uuid, version timestamptz, operation text, fields jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  previous public.subscriptions;
  market uuid;
  plan uuid;
  starts timestamptz;
  ends timestamptz;
  description text;
  result uuid;
begin
  if not (select app_private.is_owner()) then raise insufficient_privilege; end if;
  if target is not null then
    select * into previous from public.subscriptions where id = target and deleted_at is null for update;
    if not found or previous.updated_at is distinct from version then
      raise exception 'subscription_changed' using errcode = '40001';
    end if;
  end if;

  if operation = 'save' then
    description := nullif(btrim(fields ->> 'commercial_text'), '');
    if previous.status = 'active' then
      update public.subscriptions set commercial_text = description where id = target returning id into result;
      return result;
    end if;
    if target is not null and previous.status <> 'pending' then
      raise exception 'invalid_subscription_status' using errcode = '22023';
    end if;
    market := (fields ->> 'supermarket_id')::uuid;
    plan := (fields ->> 'plan_id')::uuid;
    if fields ? 'starts_on' then
      starts := (fields ->> 'starts_on')::date::timestamp at time zone 'America/Sao_Paulo';
      ends := ((fields ->> 'ends_on')::date + 1)::timestamp at time zone 'America/Sao_Paulo';
    else
      starts := (fields ->> 'starts_at')::timestamptz;
      ends := (fields ->> 'ends_at')::timestamptz;
    end if;
    if starts is null or (ends is not null and ends <= starts)
      or not exists (select 1 from public.supermarkets where id = market and deleted_at is null)
      or not exists (select 1 from public.plans where id = plan and active and deleted_at is null) then
      raise exception 'invalid_subscription_fields' using errcode = '22023';
    end if;
    if target is null then
      insert into public.subscriptions (supermarket_id, plan_id, starts_at, ends_at, commercial_text)
      values (market, plan, starts, ends, description) returning id into result;
    else
      update public.subscriptions set supermarket_id = market, plan_id = plan, starts_at = starts,
        ends_at = ends, commercial_text = description where id = target returning id into result;
    end if;
    return result;
  end if;

  if target is null then raise exception 'invalid_subscription_status' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(hashtextextended('commercial:' || previous.supermarket_id, 0));
  if operation = 'approve' and previous.status = 'pending' then
    if (previous.ends_at is not null and previous.ends_at <= now())
      or not exists (select 1 from public.supermarkets where id = previous.supermarket_id and active and deleted_at is null)
      or not exists (select 1 from public.plans where id = previous.plan_id and active and deleted_at is null) then
      raise exception 'invalid_subscription_fields' using errcode = '22023';
    end if;
    if exists (select 1 from public.subscriptions s where s.supermarket_id = previous.supermarket_id
        and s.id <> target and s.status = 'active' and s.deleted_at is null
        and s.approved_at is not null and s.approved_by is not null
        and tstzrange(s.starts_at, s.ends_at, '[)') && tstzrange(previous.starts_at, previous.ends_at, '[)')) then
      raise exception 'subscription_period_overlap' using errcode = '23P01';
    end if;
    update public.subscriptions set status = 'active', approved_by = (select auth.uid()), approved_at = now()
      where id = target returning id into result;
  elsif operation = 'end' and previous.status = 'active' and previous.starts_at <= now() then
    update public.subscriptions set status = 'ended', ends_at = least(ends_at, now())
      where id = target returning id into result;
  elsif operation = 'cancel' and (previous.status = 'pending'
    or (previous.status = 'active' and previous.starts_at > now())) then
    update public.subscriptions set status = 'cancelled' where id = target returning id into result;
  else
    raise exception 'invalid_subscription_status' using errcode = '22023';
  end if;
  return result;
end;
$$;
revoke insert, update on public.subscriptions from authenticated;
revoke all on function app_private.write_subscription(uuid,timestamptz,text,jsonb) from public, anon, authenticated;
grant execute on function app_private.write_subscription(uuid,timestamptz,text,jsonb) to authenticated;

create or replace function public.write_subscription(target uuid, version timestamptz, operation text, fields jsonb)
returns uuid language sql security invoker set search_path = ''
as $$ select app_private.write_subscription(target, version, operation, fields); $$;
revoke all on function public.write_subscription(uuid,timestamptz,text,jsonb) from public, anon, authenticated;
grant execute on function public.write_subscription(uuid,timestamptz,text,jsonb) to authenticated;

create or replace function app_private.enforce_flyer_plan()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  starts timestamptz := greatest(now(), new.valid_from);
  activating boolean := false;
  instant timestamptz;
  quota integer;
begin
  if new.status not in ('scheduled', 'published') or new.deleted_at is not null
    or new.valid_from is null or new.valid_until is null or new.valid_until < starts then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if old.status = new.status and old.supermarket_id = new.supermarket_id and old.deleted_at is null
      and new.valid_from >= old.valid_from and new.valid_until <= old.valid_until then
      return new;
    end if;
    activating := old.status = 'scheduled' and new.status = 'published'
      and old.supermarket_id = new.supermarket_id and old.valid_from = new.valid_from and old.valid_until = new.valid_until;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('commercial:' || new.supermarket_id, 0));
  for instant in
    select starts
    union
    select f.valid_from from public.flyers f
    where f.supermarket_id = new.supermarket_id and f.id <> new.id and f.deleted_at is null
      and f.status in ('published', 'scheduled') and (not activating or f.status = 'published')
      and f.valid_from > starts and f.valid_from <= new.valid_until
    union
    select boundary.point from public.subscriptions s
    cross join lateral (values (s.starts_at), (s.ends_at)) boundary(point)
    where s.supermarket_id = new.supermarket_id and s.status = 'active' and s.deleted_at is null
      and boundary.point > starts and boundary.point <= new.valid_until
  loop
    quota := app_private.market_plan_limit(new.supermarket_id, instant);
    if quota is not null and (select count(*) from (
      select 1 from public.flyers f
      where f.supermarket_id = new.supermarket_id and f.id <> new.id and f.deleted_at is null
        and f.status in ('published', 'scheduled') and (not activating or f.status = 'published')
        and f.valid_from <= instant and f.valid_until >= instant limit quota
    ) occupied) >= quota then
      raise exception 'flyer_plan_limit' using errcode = 'P9001';
    end if;
  end loop;
  return new;
end;
$$;
revoke all on function app_private.enforce_flyer_plan() from public, anon, authenticated;
drop trigger if exists enforce_flyer_plan on public.flyers;
create trigger enforce_flyer_plan before insert or update of status, valid_from, valid_until, supermarket_id, deleted_at
on public.flyers for each row execute function app_private.enforce_flyer_plan();

create or replace function app_private.publish_due_flyers()
returns void language plpgsql set search_path = ''
as $$
declare item record;
begin
  for item in
    select f.id from public.flyers f
    where f.status = 'scheduled' and f.deleted_at is null and f.purge_token is null
      and f.valid_from <= now() and f.valid_until >= now()
    order by f.supermarket_id, f.valid_from, f.id for update skip locked
  loop
    begin
      update public.flyers set status = 'published' where id = item.id;
    exception when sqlstate 'P9001' then
      -- A subsequent run may publish the flyer if space becomes available.
      continue;
    end;
  end loop;
end;
$$;

create or replace function app_private.public_market_commercial(target uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'commercial_page', coalesce(p.benefits -> 'commercial_page' = 'true'::jsonb, false),
    'commercial_text', case when p.benefits -> 'commercial_page' = 'true'::jsonb then s.commercial_text end,
    'home_featured', coalesce(p.benefits -> 'home_featured' = 'true'::jsonb, false),
    'market_banner', coalesce(p.benefits -> 'market_banner' = 'true'::jsonb, false)
  )
  from app_private.approved_subscription(target, now()) s
  join public.plans p on p.id = s.plan_id
  where exists (select 1 from public.public_supermarkets_v m where m.id = target);
$$;
revoke all on function app_private.public_market_commercial(uuid) from public, anon, authenticated;
grant execute on function app_private.public_market_commercial(uuid) to anon, authenticated, service_role;

create or replace function public.public_market_commercial(target uuid)
returns jsonb language sql stable security invoker set search_path = ''
as $$ select app_private.public_market_commercial(target); $$;
revoke all on function public.public_market_commercial(uuid) from public, anon, authenticated;
grant execute on function public.public_market_commercial(uuid) to anon, authenticated, service_role;

create or replace function app_private.owner_market_plan(target uuid)
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select name from public.plans where id = (app_private.approved_subscription(target, now())).plan_id),
    (select name from public.plans where slug = 'gratuito' and active and deleted_at is null), 'Gratuito')
  where (select app_private.is_owner());
$$;
revoke all on function app_private.owner_market_plan(uuid) from public, anon, authenticated;
grant execute on function app_private.owner_market_plan(uuid) to authenticated;

create or replace function public.owner_market_plan(target uuid)
returns text language sql stable security invoker set search_path = ''
as $$ select app_private.owner_market_plan(target); $$;
revoke all on function public.owner_market_plan(uuid) from public, anon, authenticated;
grant execute on function public.owner_market_plan(uuid) to authenticated;

create or replace function public.market_view_report(target uuid)
returns integer language sql stable security invoker set search_path = ''
as $$
  select case when exists (
    select 1 from public.subscriptions s join public.plans p on p.id = s.plan_id
    where s.supermarket_id = target and s.status = 'active' and s.deleted_at is null
      and s.approved_at is not null and s.approved_by is not null and s.starts_at <= now()
      and (s.ends_at is null or s.ends_at > now()) and p.active and p.deleted_at is null
      and p.benefits -> 'view_report' = 'true'::jsonb
  ) then (select count(*)::integer from public.flyer_views v join public.flyers f on f.id = v.flyer_id where f.supermarket_id = target) end
  where (select app_private.is_owner());
$$;
revoke all on function public.market_view_report(uuid) from public, anon, authenticated;
grant execute on function public.market_view_report(uuid) to authenticated;

grant select (supermarket_id) on public.ad_campaigns to anon;
create or replace view public.public_ad_campaigns_v with (security_invoker = true) as
select a.id, a.name, a.starts_at, a.ends_at, s.slot_key, s.position
from public.ad_campaigns a
join public.advertisers advertiser on advertiser.id = a.advertiser_id
join public.ad_slots s on s.id = a.slot_id
where a.status = 'active' and a.deleted_at is null and a.starts_at <= now() and a.ends_at >= now()
  and advertiser.active and advertiser.deleted_at is null
  and s.kind = 'sponsored' and s.enabled and s.deleted_at is null
  and (a.supermarket_id is null or app_private.public_market_commercial(a.supermarket_id) -> 'market_banner' = 'true'::jsonb);


drop policy if exists public_current on public.ad_campaigns;
create policy public_current on public.ad_campaigns for select to anon using (
  status = 'active' and deleted_at is null and starts_at <= now() and ends_at >= now()
  and exists (select 1 from public.advertisers a where a.id = advertiser_id and a.active and a.deleted_at is null)
  and exists (select 1 from public.ad_slots s where s.id = slot_id and s.kind = 'sponsored' and s.enabled and s.deleted_at is null)
  and (supermarket_id is null or app_private.public_market_commercial(supermarket_id) -> 'market_banner' = 'true'::jsonb)
);

create or replace function app_private.validate_financial_record()
returns trigger language plpgsql set search_path = ''
as $$
declare customer uuid;
begin
  if new.subscription_id is not null and new.campaign_id is not null then
    raise exception 'invalid_finance_reference' using errcode = '22023';
  elsif new.subscription_id is not null then
    select supermarket_id into customer from public.subscriptions where id = new.subscription_id;
    if not found or new.advertiser_id is not null or (new.supermarket_id is not null and new.supermarket_id <> customer) then
      raise exception 'invalid_finance_reference' using errcode = '22023';
    end if;
    new.supermarket_id := customer;
  elsif new.campaign_id is not null then
    select advertiser_id into customer from public.ad_campaigns where id = new.campaign_id;
    if not found or new.supermarket_id is not null or (new.advertiser_id is not null and new.advertiser_id <> customer) then
      raise exception 'invalid_finance_reference' using errcode = '22023';
    end if;
    new.advertiser_id := customer;
  elsif num_nonnulls(new.supermarket_id, new.advertiser_id) <> 1 then
    raise exception 'invalid_finance_reference' using errcode = '22023';
  end if;

  if new.receipt_path is not null and new.receipt_path is distinct from (case when tg_op = 'UPDATE' then old.receipt_path end)
    and new.receipt_path !~ ('^' || new.id::text || '/[a-f0-9-]{36}[.](pdf|jpg|png|webp)$') then
    raise exception 'invalid_receipt_path' using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function app_private.validate_financial_record() from public, anon, authenticated;
drop trigger if exists validate_financial_record on public.financial_records;
create trigger validate_financial_record before insert or update of supermarket_id, advertiser_id, subscription_id, campaign_id, receipt_path
on public.financial_records for each row execute function app_private.validate_financial_record();

-- Requests for receipts are authorized and signed in the Edge Function.
drop policy if exists encarte_owner_read_private on storage.objects;
create policy encarte_owner_read_private on storage.objects for select to authenticated
  using (bucket_id = 'ad-assets-private' and (select app_private.is_owner()));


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
    select flyer.*, category.name as label,
      case when coalesce(target_market, '') = '' then
        coalesce(app_private.public_market_commercial(flyer.supermarket_id) -> 'home_featured' = 'true'::jsonb, false)
      else false end as featured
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
    order by featured desc, flyer.valid_from desc, flyer.id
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
  order by selected.featured desc, selected.valid_from desc, selected.id;
$$;
revoke all on function public.flyer_catalog_page(text, text, text, text, int) from public, anon, authenticated;
grant execute on function public.flyer_catalog_page(text, text, text, text, int) to anon, service_role;

