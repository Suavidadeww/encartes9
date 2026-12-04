begin;
create extension if not exists pgtap with schema extensions;
select extensions.plan(1);

insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000000011', 'owner2@example.test'),
  ('00000000-0000-4000-8000-000000000012', 'editor2@example.test'),
  ('00000000-0000-4000-8000-000000000013', 'disabled@example.test');

insert into public.admin_users (user_id, role, active) values
  ('00000000-0000-4000-8000-000000000011', 'owner', true),
  ('00000000-0000-4000-8000-000000000012', 'editor', true),
  ('00000000-0000-4000-8000-000000000013', 'editor', false);

set local role anon;
do $$
begin
  if has_function_privilege('public.current_admin_role()', 'EXECUTE') then
    raise exception 'Anonymous may not query administrative roles';
  end if;
end;
$$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000013', true);
do $$
begin
  if public.current_admin_role() is not null then
    raise exception 'An inactive administrator was authenticated as staff';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000012', true);
do $$
begin
  if public.current_admin_role() is distinct from 'editor' then
    raise exception 'The editor did not receive their own role';
  end if;
  insert into public.categories (name, slug) values ('Audit fixture', 'audit-fixture');
  update public.categories set name = 'Audit fixture updated' where slug = 'audit-fixture';
  update public.admin_users set role = 'owner' where user_id = auth.uid();
  if found or public.current_admin_role() is distinct from 'editor' then
    raise exception 'An editor was able to change their role';
  end if;
  if exists (select 1 from public.admin_logs) or has_table_privilege('public.admin_logs', 'INSERT') then
    raise exception 'An editor can read or forge audit logs';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000011', true);
do $$
begin
  if public.current_admin_role() is distinct from 'owner' then
    raise exception 'The owner did not receive their own role';
  end if;
  if not exists (
    select 1 from public.admin_logs
    where entity_table = 'categories' and action = 'update'
      and actor_id = '00000000-0000-4000-8000-000000000012'
      and before_data ->> 'name' = 'Audit fixture'
      and after_data ->> 'name' = 'Audit fixture updated'
  ) then
    raise exception 'Administrative audit missed the actor or changed values';
  end if;
end;
$$;
reset role;

select extensions.pass('role RPC, role escalation prevention and audit history');
select * from extensions.finish();
rollback;
