begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000031', 'catalog-owner@example.test'),
  ('00000000-0000-4000-8000-000000000032', 'catalog-editor@example.test'),
  ('00000000-0000-4000-8000-000000000033', 'catalog-visitor@example.test');
insert into public.admin_users (user_id, role) values
  ('00000000-0000-4000-8000-000000000031', 'owner'),
  ('00000000-0000-4000-8000-000000000032', 'editor');

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000031', true);

insert into public.cities (id, name, slug, state, active) values
  ('10000000-0000-4000-8000-000000000031', 'São José', 'catalog-sao-jose', 'SP', true),
  ('10000000-0000-4000-8000-000000000032', 'Maceió', 'catalog-maceio', 'AL', true),
  ('10000000-0000-4000-8000-000000000033', 'Curitiba', 'catalog-curitiba', 'PR', false);
do $$
begin
  if not public.set_default_city('10000000-0000-4000-8000-000000000031') then
    raise exception 'An active city could not become the default';
  end if;
  if public.set_default_city('10000000-0000-4000-8000-000000000033') then
    raise exception 'An inactive city became the default';
  end if;
  if not public.set_default_city('10000000-0000-4000-8000-000000000032') then
    raise exception 'The default city could not be changed';
  end if;
  if (select array_agg(search_name) from public.cities where is_default) is distinct from array['maceio'] then
    raise exception 'The default city was not unique and searchable';
  end if;
  begin
    update public.cities set active = false where is_default;
    raise exception 'The default city was deactivated';
  exception when check_violation then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000032', true);
do $$
begin
  begin
    perform public.set_default_city(null);
    raise exception 'An editor changed the default city';
  exception when insufficient_privilege then null;
  end;

  update public.cities set name = 'Blocked' where is_default;
  if found then raise exception 'An editor updated the city'; end if;
end;
$$;

insert into public.categories (id, name, slug, sort_order)
values ('20000000-0000-4000-8000-000000000031', 'Açougues', 'catalog-acougues', 10);
insert into public.supermarkets (id, city_id, category_id, name, slug, phone)
values (
  '30000000-0000-4000-8000-000000000031', '10000000-0000-4000-8000-000000000031',
  '20000000-0000-4000-8000-000000000031', 'Mercadão', 'mercadao', '5551234'
);
reset role;
insert into public.flyers (city_id, supermarket_id, category_id, title, slug, status, valid_from, valid_until)
values (
  '10000000-0000-4000-8000-000000000031', '30000000-0000-4000-8000-000000000031',
  '20000000-0000-4000-8000-000000000031', 'Vigente', 'catalog-flyer', 'published',
  now() - interval '1 day', now() + interval '1 day'
);
set local role authenticated;
update public.supermarkets set phone = '5551235' where slug = 'mercadao';

reset role;
set local role anon;
do $$
begin
  if not exists (select 1 from public.public_flyers_v where slug = 'catalog-flyer') then
    raise exception 'A published flyer was not public';
  end if;
  if not exists (select 1 from public.cities where is_default and slug = 'catalog-maceio') then
    raise exception 'The configured default city was not public';
  end if;
  if has_function_privilege('public.supermarket_history(uuid,integer)', 'EXECUTE') then
    raise exception 'Anonymous users can call the admin history function';
  end if;
end;
$$;

reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000032', true);
update public.supermarkets set active = false where slug = 'mercadao';
do $$
begin
  if not exists (select 1 from public.flyers where slug = 'catalog-flyer') then
    raise exception 'Deactivating a supermarket removed its flyers';
  end if;
  if exists (select 1 from public.public_flyers_v where slug = 'catalog-flyer') then
    raise exception 'Deactivating a supermarket did not hide its flyers';
  end if;
end;
$$;

update public.supermarkets set active = false, deleted_at = now() where slug = 'mercadao';
do $$
begin
  if not exists (
    select 1 from public.supermarket_history('30000000-0000-4000-8000-000000000031', 0)
    where action = 'update' and changed_fields = array['phone']
  ) then
    raise exception 'A scoped market edit was not visible';
  end if;
  if not exists (
    select 1 from public.supermarket_history('30000000-0000-4000-8000-000000000031', 0)
    where action = 'archive'
  ) then
    raise exception 'An archive was not recorded';
  end if;
  if exists (select 1 from public.admin_logs) then
    raise exception 'A scoped history grant exposed the complete audit log';
  end if;
  if (select search_name from public.categories where slug = 'catalog-acougues') is distinct from 'acougues' then
    raise exception 'The category name was not searchable without accents';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000033', true);
do $$
begin
  if exists (select 1 from public.supermarket_history('30000000-0000-4000-8000-000000000031', 0)) then
    raise exception 'An authenticated visitor could see administrative history';
  end if;
end;
$$;
reset role;

select extensions.pass('catalog editing, historical access, default city and public visibility');
select * from extensions.finish();
rollback;
