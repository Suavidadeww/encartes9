-- Expose only the caller's role and audit administrative mutations in the database.
create or replace function public.current_admin_role()
returns text
language sql stable security invoker
set search_path = ''
as $$ select app_private.active_admin_role(); $$;

revoke all on function public.current_admin_role() from public, anon, authenticated;
grant execute on function public.current_admin_role() to authenticated;

create or replace function app_private.log_admin_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  old_data jsonb;
  new_data jsonb;
begin
  if tg_op <> 'INSERT' then old_data := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then new_data := to_jsonb(new); end if;

  if tg_table_name = 'ai_providers' then
    old_data := old_data - array['vault_secret_id', 'key_last4', 'base_url'];
    new_data := new_data - array['vault_secret_id', 'key_last4', 'base_url'];
  elsif tg_table_name = 'site_settings' then
    old_data := old_data - 'value';
    new_data := new_data - 'value';
  end if;

  insert into public.admin_logs (actor_id, action, entity_table, entity_id, before_data, after_data)
  values (
    (select auth.uid()), lower(tg_op), tg_table_name,
    coalesce(new_data ->> 'id', old_data ->> 'id')::uuid, old_data, new_data
  );
  return null;
end;
$$;

revoke all on function app_private.log_admin_change() from public, anon, authenticated, service_role;

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'admin_users', 'cities', 'categories', 'supermarkets', 'flyers', 'flyer_files',
    'ad_slots', 'advertisers', 'ad_campaigns', 'plans', 'subscriptions',
    'financial_records', 'site_settings', 'ai_providers'
  ] loop
    execute format('create or replace trigger audit_admin_change after insert or update or delete on public.%I
      for each row execute function app_private.log_admin_change()', table_name);
  end loop;
end;
$$;
