-- Publication is independent of the commercial plan.
drop trigger if exists enforce_flyer_plan on public.flyers;
drop function if exists app_private.enforce_flyer_plan();
drop function if exists app_private.market_plan_limit(uuid, timestamptz);

update public.plans set max_active_flyers = null where max_active_flyers is not null;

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
    update public.flyers set status = 'published' where id = item.id;
  end loop;
end;
$$;
