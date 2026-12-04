begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into public.cities (id, name, slug, state, is_default) values
  ('10000000-0000-4000-8000-000000000061', 'Ponta Grossa', 'catalogo-ponta-grossa', 'PR', true),
  ('10000000-0000-4000-8000-000000000062', 'Castro', 'catalogo-castro', 'PR', false);
insert into public.categories (id, name, slug) values
  ('20000000-0000-4000-8000-000000000061', 'Atacarejos', 'catalogo-atacarejos'),
  ('20000000-0000-4000-8000-000000000062', 'Mercados', 'catalogo-mercados');
insert into public.supermarkets (id, city_id, category_id, name, slug, active) values
  ('30000000-0000-4000-8000-000000000061', '10000000-0000-4000-8000-000000000061', '20000000-0000-4000-8000-000000000061', 'São José', 'catalogo-sao-jose', true),
  ('30000000-0000-4000-8000-000000000062', '10000000-0000-4000-8000-000000000061', '20000000-0000-4000-8000-000000000062', 'Mercado 100%', 'catalogo-mercado-100', true),
  ('30000000-0000-4000-8000-000000000063', '10000000-0000-4000-8000-000000000062', '20000000-0000-4000-8000-000000000061', 'São José', 'catalogo-sao-jose', true),
  ('30000000-0000-4000-8000-000000000064', '10000000-0000-4000-8000-000000000061', '20000000-0000-4000-8000-000000000061', 'São José Inativo', 'catalogo-inativo', false);
insert into public.flyers (id, city_id, supermarket_id, category_id, title, slug, status, valid_from, valid_until)
select ('40000000-0000-4000-8000-00000000006' || id)::uuid,
  ('10000000-0000-4000-8000-00000000006' || city)::uuid,
  ('30000000-0000-4000-8000-00000000006' || market)::uuid,
  ('20000000-0000-4000-8000-00000000006' || category)::uuid,
  slug, slug, state, now() + start_value::interval, now() + end_value::interval
from (values
  (1, 1, 1, 1, 'vigente', 'published', '-4 day', '2 day'),
  (2, 1, 2, 2, 'outro', 'published', '-1 day', '1 day'),
  (3, 1, 1, 1, 'vencido', 'published', '-2 day', '-1 day'),
  (4, 1, 1, 1, 'rascunho', 'draft', '-1 day', '2 day'),
  (5, 1, 4, 1, 'mercado-inativo', 'published', '-1 day', '1 day'),
  (6, 2, 3, 1, 'castro', 'published', '-1 day', '1 day'),
  (7, 1, 1, 1, 'futuro', 'published', '1 day', '2 day')
) as items(id, city, market, category, slug, state, start_value, end_value);
insert into public.flyer_files (id, flyer_id, storage_path, mime_type, size_bytes, width, height, page_count, sort_order, thumb_paths)
values
  ('50000000-0000-4000-8000-000000000062', '40000000-0000-4000-8000-000000000061', 'catalogo/pagina-2.jpg', 'image/jpeg', 100, 900, 1200, 1, 1, '{}'),
  ('50000000-0000-4000-8000-000000000061', '40000000-0000-4000-8000-000000000061', 'catalogo/pagina-1.jpg', 'image/jpeg', 100, 1477, 2363, 1, 0, '{"480":"catalogo/thumb.webp"}'),
  ('50000000-0000-4000-8000-000000000063', '40000000-0000-4000-8000-000000000063', 'catalogo/vencido.jpg', 'image/jpeg', 100, 1477, 2363, 1, 0, '{}'),
  ('50000000-0000-4000-8000-000000000064', '40000000-0000-4000-8000-000000000064', 'catalogo/rascunho.jpg', 'image/jpeg', 100, 1477, 2363, 1, 0, '{}'),
  ('50000000-0000-4000-8000-000000000065', '40000000-0000-4000-8000-000000000065', 'catalogo/inativo.jpg', 'image/jpeg', 100, 1477, 2363, 1, 0, '{}');

insert into public.site_settings (setting_key, value) values
  ('public_contact_email', '"contato@example.test"'),
  ('private_test_setting', '"private-value"');

set local role anon;
do $$
declare
  result record;
begin
  if (select array_agg(slug order by slug) from public.flyer_catalog_page('catalogo-ponta-grossa')) is distinct from array['outro','vigente'] then
    raise exception 'The public catalog exposed a draft, future, inactive or expired flyer';
  end if;
  if (select array_agg(slug) from public.flyer_catalog_page('catalogo-ponta-grossa', 'SAO JOSÉ', 'catalogo-atacarejos')) is distinct from array['vigente'] then
    raise exception 'Server-side accent insensitive search failed';
  end if;
  if (select array_agg(slug) from public.flyer_catalog_page('catalogo-ponta-grossa', '100%')) is distinct from array['outro']
    or exists(select 1 from public.flyer_catalog_page('catalogo-ponta-grossa', '%')) is false then
    raise exception 'Search wildcards were not treated as literals';
  end if;
  if exists(select 1 from public.flyer_catalog_page('catalogo-ponta-grossa', '_')) then
    raise exception 'An underscore matched as a SQL wildcard';
  end if;
  if (select array_agg(slug) from public.flyer_catalog_page('catalogo-castro', '', '', 'catalogo-sao-jose')) is distinct from array['castro'] then
    raise exception 'The store and city scope was incorrect';
  end if;

  select * into result from public.flyer_catalog_page('catalogo-ponta-grossa', '', '', 'catalogo-sao-jose');
  if not found or result.cover_id <> '50000000-0000-4000-8000-000000000061'::uuid or result.page_count <> 2
    or result.cover_width <> 1477 or result.cover_height <> 2363 or not result.thumbnail_480 or result.thumbnail_960 then
    raise exception 'The first page and cover dimensions did not match the uploaded original';
  end if;
  if has_function_privilege('public.resolve_flyer_media_lease(uuid,text)', 'EXECUTE')
    or has_function_privilege('public.resolve_flyer_media(uuid,text)', 'EXECUTE')
    or has_column_privilege('public.flyer_files', 'thumb_paths', 'SELECT')
    or has_column_privilege('public.flyer_files', 'storage_path', 'SELECT')
    or has_table_privilege('public.site_settings', 'SELECT') then
    raise exception 'A public client could bypass the private media or settings boundary';
  end if;
  if public.public_contact_email() is distinct from 'contato@example.test' then
    raise exception 'The allowlisted contact was unavailable';
  end if;
  if exists (select 1 from public.public_flyer_page_assets_v where flyer_id in (
    '40000000-0000-4000-8000-000000000063', '40000000-0000-4000-8000-000000000064'
  )) then raise exception 'Unavailable flyer asset details were exposed'; end if;
end;
$$;

reset role;
set local role service_role;
do $$
begin
  if (select storage_path from public.resolve_flyer_media('50000000-0000-4000-8000-000000000061', 'original')) is distinct from 'catalogo/pagina-1.jpg'
    or (select mime_type from public.resolve_flyer_media('50000000-0000-4000-8000-000000000061', '480')) is distinct from 'image/webp' then
    raise exception 'The Edge role could not resolve the approved original or derivative';
  end if;
  if (select valid_until from public.resolve_flyer_media_lease('50000000-0000-4000-8000-000000000061', 'original'))
      is distinct from now() + interval '2 days' then
    raise exception 'The original did not receive the current validity bound';
  end if;
  if exists (select 1 from public.resolve_flyer_media_lease('50000000-0000-4000-8000-000000000063', 'original'))
    or exists (select 1 from public.resolve_flyer_media('50000000-0000-4000-8000-000000000063', 'original'))
    or exists (select 1 from public.resolve_flyer_media('50000000-0000-4000-8000-000000000064', 'original'))
    or exists (select 1 from public.resolve_flyer_media('50000000-0000-4000-8000-000000000065', 'original')) then
    raise exception 'The media function bypassed the public validity rule';
  end if;
end;
$$;
reset role;

select extensions.pass('public catalog search, coverage, city isolation and guarded media');
select * from extensions.finish();
rollback;
