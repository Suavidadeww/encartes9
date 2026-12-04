-- Enforce application roles and expose public catalog columns and currently visible rows.
create or replace function app_private.active_admin_role()
returns text
language sql stable security definer
set search_path = ''
as $$
  select role from public.admin_users where user_id = (select auth.uid()) and active;
$$;

create or replace function app_private.is_admin()
returns boolean
language sql stable
set search_path = ''
as $$ select app_private.active_admin_role() is not null; $$;

create or replace function app_private.is_owner()
returns boolean
language sql stable
set search_path = ''
as $$ select coalesce(app_private.active_admin_role() = 'owner', false); $$;

revoke all on function app_private.active_admin_role(), app_private.is_admin(), app_private.is_owner()
  from public, anon;
grant execute on function app_private.active_admin_role(), app_private.is_admin(), app_private.is_owner()
  to authenticated, service_role;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'admin_users', 'cities', 'categories', 'supermarkets', 'flyers', 'flyer_files',
    'ad_slots', 'advertisers', 'ad_campaigns', 'plans', 'subscriptions', 'financial_records',
    'page_views', 'flyer_views', 'ad_clicks', 'admin_logs', 'site_settings', 'daily_stats',
    'flyer_tombstones', 'ai_providers'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
    execute format('grant all on public.%I to service_role', table_name);
  end loop;

  foreach table_name in array array['categories', 'supermarkets', 'flyers', 'flyer_files'] loop
    execute format('grant select, insert, update on public.%I to authenticated', table_name);
    execute format('drop policy if exists staff_manage on public.%I', table_name);
    execute format('create policy staff_manage on public.%I for all to authenticated
      using ((select app_private.is_admin())) with check ((select app_private.is_admin()))', table_name);
  end loop;

  foreach table_name in array array[
    'admin_users', 'cities', 'ad_slots', 'advertisers', 'ad_campaigns', 'plans',
    'subscriptions', 'financial_records', 'site_settings'
  ] loop
    execute format('grant select, insert, update on public.%I to authenticated', table_name);
    execute format('drop policy if exists owner_manage on public.%I', table_name);
    execute format('create policy owner_manage on public.%I for all to authenticated
      using ((select app_private.is_owner())) with check ((select app_private.is_owner()))', table_name);
  end loop;

  foreach table_name in array array['page_views', 'flyer_views', 'ad_clicks', 'admin_logs', 'daily_stats', 'flyer_tombstones'] loop
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('drop policy if exists owner_read on public.%I', table_name);
    execute format('create policy owner_read on public.%I for select to authenticated
      using ((select app_private.is_owner()))', table_name);
  end loop;
end;
$$;

-- Plans are assigned only through the future owner-authorized commercial workflow.
revoke insert, update on public.supermarkets from authenticated;
grant insert (id, city_id, category_id, name, slug, logo_url, address, phone, whatsapp,
  website_url, social_links, description, active, deleted_at) on public.supermarkets to authenticated;
grant update (city_id, category_id, name, slug, logo_url, address, phone, whatsapp,
  website_url, social_links, description, active, deleted_at) on public.supermarkets to authenticated;

drop policy if exists staff_read on public.cities;
create policy staff_read on public.cities for select to authenticated
  using ((select app_private.is_admin()));

grant select (id, name, slug, state, active, deleted_at) on public.cities to anon;
drop policy if exists public_active on public.cities;
create policy public_active on public.cities for select to anon using (active and deleted_at is null);

grant select (id, name, slug, sort_order, active, deleted_at) on public.categories to anon;
drop policy if exists public_active on public.categories;
create policy public_active on public.categories for select to anon using (active and deleted_at is null);

grant select (
  id, city_id, category_id, name, search_name, slug, logo_url, address, phone, whatsapp,
  website_url, social_links, description, active, deleted_at
) on public.supermarkets to anon;
drop policy if exists public_active on public.supermarkets;
create policy public_active on public.supermarkets for select to anon using (
  active and deleted_at is null
  and exists (select 1 from public.cities c where c.id = city_id and c.active and c.deleted_at is null)
);

grant select (
  id, city_id, supermarket_id, category_id, title, slug, description, status, valid_from, valid_until, deleted_at
) on public.flyers to anon;
drop policy if exists public_current on public.flyers;
create policy public_current on public.flyers for select to anon using (
  status = 'published' and deleted_at is null and valid_from <= now() and valid_until >= now()
  and exists (select 1 from public.supermarkets s where s.id = supermarket_id and s.active and s.deleted_at is null)
  and exists (select 1 from public.cities c where c.id = city_id and c.active and c.deleted_at is null)
);

grant select (id, flyer_id, mime_type, width, height, page_count, sort_order) on public.flyer_files to anon;
drop policy if exists public_current on public.flyer_files;
create policy public_current on public.flyer_files for select to anon
  using (exists (select 1 from public.flyers f where f.id = flyer_id));

grant select (id, active, deleted_at) on public.advertisers to anon;
drop policy if exists public_active on public.advertisers;
create policy public_active on public.advertisers for select to anon using (active and deleted_at is null);

grant select (id, slot_key, kind, position, enabled, deleted_at) on public.ad_slots to anon;
drop policy if exists public_active on public.ad_slots;
create policy public_active on public.ad_slots for select to anon using (enabled and deleted_at is null);

grant select (id, advertiser_id, slot_id, name, starts_at, ends_at, status, deleted_at) on public.ad_campaigns to anon;
drop policy if exists public_current on public.ad_campaigns;
create policy public_current on public.ad_campaigns for select to anon using (
  status = 'active' and deleted_at is null and starts_at <= now() and ends_at >= now()
  and exists (select 1 from public.advertisers a where a.id = advertiser_id and a.active and a.deleted_at is null)
  and exists (select 1 from public.ad_slots s where s.id = slot_id and s.kind = 'sponsored' and s.enabled and s.deleted_at is null)
);

create or replace view public.public_supermarkets_v with (security_invoker = true) as
select m.id, m.city_id, m.category_id, m.name, m.search_name, m.slug, m.logo_url,
  m.address, m.phone, m.whatsapp, m.website_url, m.social_links, m.description,
  c.slug as city_slug, c.name as city_name, c.state
from public.supermarkets m
join public.cities c on c.id = m.city_id
where m.active and m.deleted_at is null and c.active and c.deleted_at is null;

create or replace view public.public_flyers_v with (security_invoker = true) as
select f.id, f.city_id, f.supermarket_id, f.category_id, f.title, f.slug, f.description,
  f.valid_from, f.valid_until, m.city_slug, m.name as supermarket_name, m.slug as supermarket_slug,
  m.search_name as supermarket_search_name
from public.flyers f
join public.public_supermarkets_v m on m.id = f.supermarket_id and m.city_id = f.city_id
where f.status = 'published' and f.deleted_at is null
  and f.valid_from <= now() and f.valid_until >= now();

create or replace view public.public_flyer_files_v with (security_invoker = true) as
select ff.id, ff.flyer_id, ff.mime_type, ff.width, ff.height, ff.page_count, ff.sort_order
from public.flyer_files ff
join public.public_flyers_v f on f.id = ff.flyer_id;

create or replace view public.public_ad_campaigns_v with (security_invoker = true) as
select a.id, a.name, a.starts_at, a.ends_at, s.slot_key, s.position
from public.ad_campaigns a
join public.advertisers advertiser on advertiser.id = a.advertiser_id
join public.ad_slots s on s.id = a.slot_id
where a.status = 'active' and a.deleted_at is null and a.starts_at <= now() and a.ends_at >= now()
  and advertiser.active and advertiser.deleted_at is null
  and s.kind = 'sponsored' and s.enabled and s.deleted_at is null;

revoke all on public.public_supermarkets_v, public.public_flyers_v, public.public_flyer_files_v,
  public.public_ad_campaigns_v from public, anon, authenticated;
grant select on public.public_supermarkets_v, public.public_flyers_v, public.public_flyer_files_v,
  public.public_ad_campaigns_v to anon, authenticated, service_role;

create or replace view public.financial_records_v with (security_invoker = true) as
select id, supermarket_id, advertiser_id, subscription_id, campaign_id, value_cents, due_on,
  received_on, payment_method, notes, receipt_path, created_at, updated_at,
  case
    when status = 'pending' and due_on < (now() at time zone 'America/Sao_Paulo')::date then 'overdue'
    else status
  end as status
from public.financial_records
where deleted_at is null;
revoke all on public.financial_records_v from public, anon, authenticated;
grant select on public.financial_records_v to authenticated, service_role;

-- Store files privately and allow authenticated staff to read only their authorized buckets.
-- Future upload endpoints will validate content server-side before writing with the server role.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('flyers', 'flyers', false, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('receipts', 'receipts', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']),
  ('ad-assets-private', 'ad-assets-private', false, 15728640, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists encarte_staff_read_flyers on storage.objects;
create policy encarte_staff_read_flyers on storage.objects for select to authenticated
  using (bucket_id = 'flyers' and (select app_private.is_admin()));

drop policy if exists encarte_owner_read_private on storage.objects;
create policy encarte_owner_read_private on storage.objects for select to authenticated
  using (bucket_id in ('receipts', 'ad-assets-private') and (select app_private.is_owner()));

