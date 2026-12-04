-- Run in the private Supabase SQL Editor after creating and confirming the Auth account.
begin;
set local encarte.initial_owner_id = '00000000-0000-0000-0000-000000000000';

do $$
declare
  target_user_id uuid := current_setting('encarte.initial_owner_id')::uuid;
begin
  lock table public.admin_users in share row exclusive mode;

  if not exists (
    select 1 from auth.users
    where id = target_user_id and email is not null and email_confirmed_at is not null
  ) then
    raise exception 'Provide the UUID of a confirmed Supabase Auth email account.';
  end if;

  if exists (select 1 from public.admin_users where role = 'owner') then
    if exists (
      select 1 from public.admin_users where user_id = target_user_id and role = 'owner' and active
    ) then return; end if;
    raise exception 'The initial owner has already been provisioned.';
  end if;

  insert into public.admin_users (user_id, role)
  values (target_user_id, 'owner')
  on conflict (user_id) do update set role = 'owner', active = true;
end;
$$;
commit;
