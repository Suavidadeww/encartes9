begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000051', 'flyer-owner@example.test'),
  ('00000000-0000-4000-8000-000000000052', 'flyer-editor@example.test');
insert into public.admin_users (user_id, role) values
  ('00000000-0000-4000-8000-000000000051', 'owner'),
  ('00000000-0000-4000-8000-000000000052', 'editor');
insert into public.cities (id, name, slug, state)
values ('10000000-0000-4000-8000-000000000051', 'Cidade teste', 'stage-five', 'SP');
insert into public.categories (id, name, slug)
values ('20000000-0000-4000-8000-000000000051', 'Categoria teste', 'stage-five');
insert into public.supermarkets (id, city_id, category_id, name, slug)
values ('30000000-0000-4000-8000-000000000051', '10000000-0000-4000-8000-000000000051',
  '20000000-0000-4000-8000-000000000051', 'Mercado teste', 'stage-five');

set local role anon;
do $$ begin
  if has_function_privilege('public.write_flyer(uuid,timestamptz,text,jsonb)', 'EXECUTE')
    or has_function_privilege('public.expired_flyer_batch(boolean)', 'EXECUTE')
    or has_function_privilege('public.expired_flyer_batch(boolean,boolean)', 'EXECUTE')
    or has_function_privilege('public.ai_slot_key(uuid)', 'EXECUTE') then
    raise exception 'Anonymous users can call workflow functions';
  end if;
end; $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000052', true);
select set_config('encarte.test_fields', '{
  "title": "Encarte teste", "slug": "stage-five",
  "supermarket_id": "30000000-0000-4000-8000-000000000051",
  "category_id": "20000000-0000-4000-8000-000000000051"
}', true);
select set_config('encarte.test_flyer', public.write_flyer(null, null, 'save', current_setting('encarte.test_fields')::jsonb) ->> 'id', true);
do $$
declare
  target uuid := current_setting('encarte.test_flyer')::uuid;
  version timestamptz := (select updated_at from public.flyers where id = target);
begin
  if has_table_privilege('public.flyer_files', 'INSERT') or has_column_privilege('public.flyers', 'status', 'UPDATE') then
    raise exception 'The editor bypassed the validation workflow';
  end if;
  if has_function_privilege('public.ai_slot_key(uuid)', 'EXECUTE') then
    raise exception 'The editor can read a Vault key';
  end if;
  begin
    perform public.write_flyer(target, version, 'publish', current_setting('encarte.test_fields')::jsonb);
    raise exception 'Publication succeeded without validated files';
  exception when invalid_parameter_value then null; end;
end;
$$;
reset role;

set local role service_role;
insert into public.flyer_upload_batches (id, flyer_id, actor_id, expected_version, manifest)
select '40000000-0000-4000-8000-000000000051', id,
  '00000000-0000-4000-8000-000000000052', updated_at, '[]'::jsonb
from public.flyers where id = current_setting('encarte.test_flyer')::uuid;

select public.commit_flyer_upload('40000000-0000-4000-8000-000000000051', '00000000-0000-4000-8000-000000000052', '[
  {"id":"50000000-0000-4000-8000-000000000051","storage_path":"stage-five/a.png","mime_type":"image/png","size_bytes":20,"width":640,"height":800,"page_count":1,"thumb_paths":{"480":"stage-five/480.webp"}},
  {"id":"50000000-0000-4000-8000-000000000052","storage_path":"stage-five/b.png","mime_type":"image/png","size_bytes":20,"width":640,"height":800,"page_count":1,"thumb_paths":{}}
]'::jsonb);

do $$
declare provider_id uuid := (select id from public.ai_providers where priority = 1);
begin
  begin
    perform public.save_ai_slot(1::smallint, null, null, '00000000-0000-4000-8000-000000000052');
    raise exception 'The editor managed AI provider credentials';
  exception when insufficient_privilege then null; end;

  perform public.save_ai_slot(1::smallint,
    '{"provider":"gemini","model":"fixture-model","active":true,"daily_limit":1}'::jsonb,
    'stage-five-fixture-key', '00000000-0000-4000-8000-000000000051');
  if public.ai_slot_key(provider_id) is distinct from 'stage-five-fixture-key' then
    raise exception 'The configured key could not be read by the server';
  end if;
  if not public.reserve_ai_slot(provider_id) or public.reserve_ai_slot(provider_id) then
    raise exception 'The daily call limit was not enforced';
  end if;
  if exists (
    select 1 from public.admin_logs
    where coalesce(after_data::text, '') like '%stage-five-fixture-key%'
  ) then raise exception 'An AI credential entered admin logs'; end if;
end; $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000052', true);
do $$
declare
  target uuid := current_setting('encarte.test_flyer')::uuid;
  version timestamptz := (select updated_at from public.flyers where id = target);
  today date := (now() at time zone 'America/Sao_Paulo')::date;
  result jsonb;
begin
  perform public.reorder_flyer_files(target, version, array[
    '50000000-0000-4000-8000-000000000052', '50000000-0000-4000-8000-000000000051'
  ]::uuid[]);
  if (select sort_order from public.flyer_files where id = '50000000-0000-4000-8000-000000000052') <> 0 then
    raise exception 'The new page sequence was not saved';
  end if;

  begin
    perform public.write_flyer(target, version - interval '1 hour', 'publish', current_setting('encarte.test_fields')::jsonb);
    raise exception 'A stale version was allowed to publish';
  exception when serialization_failure then null; end;

  result := public.write_flyer(target, (select updated_at from public.flyers where id = target),
    'schedule', current_setting('encarte.test_fields')::jsonb || jsonb_build_object('valid_from', today + 1));
  if result ->> 'status' <> 'scheduled' or result ->> 'validity_source' <> 'default'
    or ((result ->> 'valid_until')::timestamptz at time zone 'America/Sao_Paulo')::time <> time '23:59:59' then
    raise exception 'Scheduling or local end-of-day calculation did not work';
  end if;
end;
$$;
reset role;

update public.flyers set valid_from = now() - interval '1 day', valid_until = now() + interval '1 day'
where id = current_setting('encarte.test_flyer')::uuid;
select app_private.publish_due_flyers();
do $$ begin
  if not exists (select 1 from public.public_flyers_v where slug = 'stage-five') then
    raise exception 'Scheduled flyer did not become visible';
  end if;
end; $$;
insert into public.flyer_views (flyer_id, city_id, flyer_title, supermarket_name, dedup_key)
select id, city_id, title, 'Mercado teste', 'stage-five-dedup'
from public.flyers where id = current_setting('encarte.test_flyer')::uuid;
update public.flyers set valid_until = now() - interval '1 second'
where id = current_setting('encarte.test_flyer')::uuid;
insert into public.flyers (id, city_id, supermarket_id, category_id, title, slug, updated_at)
select '40000000-0000-4000-8000-000000000099', city_id, supermarket_id, category_id,
  'Rascunho preservado', 'rascunho-preservado', now() - interval '100 days'
from public.flyers where id = current_setting('encarte.test_flyer')::uuid;

set local role service_role;
do $$
declare
  target uuid := current_setting('encarte.test_flyer')::uuid;
  claim record;
  finalized boolean;
begin
  if exists (select 1 from public.public_flyers_v where id = target) then
    raise exception 'Expired flyer was publicly visible';
  end if;
  if exists (select 1 from public.expired_flyer_batch(true, true) where id = '40000000-0000-4000-8000-000000000099') then
    raise exception 'The expiration schedule would remove an abandoned draft';
  end if;
  select * into claim from public.expired_flyer_batch(true, true) where id = target;
  if not found or claim.token is not null or cardinality(claim.paths) <> 3 then
    raise exception 'Dry-run did not report the original paths and derivative';
  end if;
  select * into claim from public.expired_flyer_batch(false) where id = target;
  finalized := public.finish_flyer_purge(target, claim.token, false);
  if finalized or not exists (select 1 from public.flyers where id = target and purge_failed_at is not null) then
    raise exception 'A failed Storage operation removed the record or missed the warning';
  end if;
  select * into claim from public.expired_flyer_batch(false) where id = target;
  if not public.finish_flyer_purge(target, claim.token, true) then raise exception 'The retry failed'; end if;
  if exists (select 1 from public.flyers where id = target)
    or not exists (select 1 from public.daily_stats where entity_id = target and total = 1)
    or not exists (select 1 from public.flyer_views where dedup_key = 'stage-five-dedup' and flyer_id is null)
    or not exists (select 1 from public.admin_logs where entity_id = target and action = 'auto_purge')
    or not public.flyer_gone('stage-five', 'stage-five') then
    raise exception 'Purge or historical continuity failed';
  end if;
end; $$;
reset role;

-- Direct uploads only require an active city, a file and an expiry.
update public.cities set is_default = false where is_default;
update public.cities set is_default = true where slug = 'stage-five';

set local role authenticated;
select set_config('encarte.direct_fields',
  jsonb_build_object('title', 'Encarte direto', 'slug', 'encarte-direto',
    'valid_until', (now() at time zone 'America/Sao_Paulo')::date + 1)::text, true);
select set_config('encarte.direct_flyer',
  public.write_flyer(null, null, 'save', current_setting('encarte.direct_fields')::jsonb) ->> 'id', true);
reset role;

set local role service_role;
insert into public.flyer_files (id, flyer_id, storage_path, mime_type, size_bytes, width, height, page_count, sort_order, thumb_paths)
select '50000000-0000-4000-8000-000000000071', id,
  'flyers/' || city_id || '/direto/' || id || '/original.png',
  'image/png', 20, 640, 800, 1, 0, jsonb_build_object('960', 'direto-fixture/960.webp')
from public.flyers where id = current_setting('encarte.direct_flyer')::uuid;
reset role;

set local role authenticated;
do $$
declare
  target uuid := current_setting('encarte.direct_flyer')::uuid;
  result jsonb;
begin
  result := public.write_flyer(target, (select updated_at from public.flyers where id = target),
    'publish', current_setting('encarte.direct_fields')::jsonb);
  if result ->> 'status' <> 'published' or result ->> 'city_id' <> '10000000-0000-4000-8000-000000000051'
    or result ->> 'supermarket_id' is not null or result ->> 'category_id' is not null then
    raise exception 'The direct flyer did not publish to the default city';
  end if;
end;
$$;
reset role;

set local role anon;
do $$ begin
  if not exists (
    select 1 from public.flyer_catalog_page('stage-five', 'direto')
    where id = current_setting('encarte.direct_flyer')::uuid and supermarket_slug is null
  ) then raise exception 'The direct flyer did not appear in the public catalog'; end if;
end; $$;
reset role;

update public.flyers set valid_until = now() - interval '1 second'
where id = current_setting('encarte.direct_flyer')::uuid;
set local role service_role;
do $$
declare
  target uuid := current_setting('encarte.direct_flyer')::uuid;
  claim record;
begin
  if exists (select 1 from public.resolve_flyer_media_lease('50000000-0000-4000-8000-000000000071', 'original')) then
    raise exception 'Expired direct media was still public';
  end if;
  select * into claim from public.expired_flyer_batch(false, true) where id = target;
  if not found or cardinality(claim.paths) <> 2 or not public.finish_flyer_purge(target, claim.token, true) then
    raise exception 'The expired direct flyer or its paths were missed';
  end if;
  if exists (select 1 from public.flyers where id = target)
    or exists (select 1 from public.flyer_files where flyer_id = target)
    or not public.flyer_gone('stage-five', 'encarte-direto') then
    raise exception 'The expired direct flyer was not fully deleted';
  end if;
end;
$$;
reset role;

select extensions.pass('draft, validated upload, publication, expiry, retry, history and Vault restrictions');
select * from extensions.finish();
rollback;
