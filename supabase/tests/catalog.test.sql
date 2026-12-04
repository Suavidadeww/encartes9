begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000001', 'owner@example.test'),
  ('00000000-0000-4000-8000-000000000002', 'editor@example.test'),
  ('00000000-0000-4000-8000-000000000003', 'visitor@example.test');
insert into public.admin_users (user_id, role) values
  ('00000000-0000-4000-8000-000000000001', 'owner'),
  ('00000000-0000-4000-8000-000000000002', 'editor');

insert into public.cities (id, name, slug, state, active) values
  ('10000000-0000-4000-8000-000000000001', 'Cidade teste', 'cidade-teste', 'SP', true),
  ('10000000-0000-4000-8000-000000000002', 'Cidade inativa', 'cidade-inativa', 'SP', false);
insert into public.categories (id, name, slug) values
  ('20000000-0000-4000-8000-000000000001', 'Categoria teste', 'categoria-teste');
insert into public.supermarkets (id, city_id, category_id, name, slug, active) values
  ('30000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Mercado São José', 'sao-jose', true),
  ('30000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 'Mercado inativo', 'inativo', false),
  ('30000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 'Mercado fora da praça', 'fora-da-praca', true);
insert into public.flyers (id, city_id, supermarket_id, category_id, title, slug, status, valid_from, valid_until)
select ('40000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  ('10000000-0000-4000-8000-00000000000' || city)::uuid,
  ('30000000-0000-4000-8000-00000000000' || market)::uuid,
  '20000000-0000-4000-8000-000000000001', title, slug, status,
  now() + start_interval::interval, now() + end_interval::interval
from (values
  (1, 1, 1, 'Vigente', 'vigente', 'published', '-1 day', '1 day'),
  (2, 1, 1, 'Vencido', 'vencido', 'published', '-2 days', '-1 day'),
  (3, 1, 1, 'Futuro', 'futuro', 'published', '1 day', '2 days'),
  (4, 1, 1, 'Rascunho', 'rascunho', 'draft', '-1 day', '1 day'),
  (5, 1, 2, 'Mercado inativo', 'mercado-inativo', 'published', '-1 day', '1 day'),
  (6, 2, 3, 'Cidade inativa', 'cidade-inativa', 'published', '-1 day', '1 day')
) as fixtures(n, city, market, title, slug, status, start_interval, end_interval);
insert into public.flyer_files (flyer_id, storage_path, mime_type, size_bytes, width, height, sort_order) values
  ('40000000-0000-4000-8000-000000000001', 'test/published.pdf', 'application/pdf', 100, 1200, 1600, 0),
  ('40000000-0000-4000-8000-000000000004', 'test/draft.pdf', 'application/pdf', 100, 1200, 1600, 0);
insert into public.financial_records (supermarket_id, value_cents, due_on)
values ('30000000-0000-4000-8000-000000000001', 100, current_date - 2);
insert into public.advertisers (id, name) values ('50000000-0000-4000-8000-000000000001', 'Advertiser fixture');
insert into public.ad_slots (id, slot_key, kind, position, enabled) values
  ('60000000-0000-4000-8000-000000000001', 'test-slot', 'sponsored', 'after_categories', true);
insert into public.ad_campaigns (advertiser_id, slot_id, name, destination_url, starts_at, ends_at, status) values
  ('50000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001',
    'Vigente', 'https://example.test', now() - interval '1 day', now() + interval '1 day', 'active'),
  ('50000000-0000-4000-8000-000000000001', '60000000-0000-4000-8000-000000000001',
    'Vencida', 'https://example.test', now() - interval '2 days', now() - interval '1 day', 'active');

insert into storage.objects (bucket_id, name) values ('receipts', 'test.pdf'), ('flyers', 'original.pdf');

set local role anon;
do $$
begin
  if (select array_agg(slug) from public.public_flyers_v) is distinct from array['vigente'] then
    raise exception 'Anonymous visibility did not match publication and date rules';
  end if;
  if (select array_agg(slug) from public.public_supermarkets_v) is distinct from array['sao-jose'] then
    raise exception 'An inactive market or city was visible';
  end if;
  if (select supermarket_search_name from public.public_flyers_v) <> 'mercado sao jose' then
    raise exception 'Public search name was not normalized';
  end if;
  if (select count(*) from public.public_flyer_files_v) <> 1 then
    raise exception 'Anonymous could see unpublished file metadata or could not see published metadata';
  end if;
  if (select array_agg(name) from public.public_ad_campaigns_v) is distinct from array['Vigente']
    or has_column_privilege('public.ad_campaigns', 'contracted_value_cents', 'SELECT') then
    raise exception 'Anonymous campaign visibility exposed dates or financial fields';
  end if;
  if exists (select 1 from storage.objects where bucket_id in ('flyers', 'receipts')) then
    raise exception 'Anonymous could access private Storage metadata';
  end if;
  if has_table_privilege('public.financial_records', 'SELECT')
    or has_table_privilege('public.admin_logs', 'SELECT')
    or has_column_privilege('public.flyer_files', 'storage_path', 'SELECT')
    or has_table_privilege('public.flyers', 'INSERT') then
    raise exception 'Anonymous has administrative privileges';
  end if;
end;
$$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
do $$
begin
  if not app_private.is_admin() or app_private.is_owner() then
    raise exception 'The editor was assigned the wrong role';
  end if;
  if exists (select 1 from public.financial_records_v)
    or exists (select 1 from storage.objects where bucket_id = 'receipts')
    or has_table_privilege('public.ai_providers', 'SELECT')
    or has_column_privilege('public.supermarkets', 'plan_id', 'UPDATE') then
    raise exception 'An editor gained access to a protected resource';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'flyers') then
    raise exception 'An editor could not read an original in the admin area';
  end if;
  update public.flyers set description = 'Updated by editor' where slug = 'rascunho';
  if not found then raise exception 'An editor could not update flyering content'; end if;
  begin
    insert into storage.objects (bucket_id, name) values ('flyers', 'direct-upload.pdf');
    raise exception 'An editor bypassed validated Storage writes';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000003', true);
do $$
begin
  if app_private.is_admin() or exists (select 1 from public.flyers)
    or exists (select 1 from storage.objects where bucket_id in ('flyers', 'receipts')) then
    raise exception 'A user without a role was authorized';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
do $$
begin
  if not app_private.is_owner()
    or not exists (select 1 from public.financial_records_v where status = 'overdue')
    or exists (select 1 from storage.objects where bucket_id = 'receipts')
    or has_table_privilege('public.ai_providers', 'SELECT')
    or has_column_privilege('public.supermarkets', 'plan_id', 'UPDATE') then
    raise exception 'Owner privileges were incorrect';
  end if;
  if (select array_agg(slug) from public.public_flyers_v) is distinct from array['vigente'] then
    raise exception 'The public view exposed drafts and expired flyers to an owner';
  end if;
end;
$$;
reset role;

select extensions.pass('catalog permissions and private Storage enforced for anon, staff and visitors');
select * from extensions.finish();
rollback;
