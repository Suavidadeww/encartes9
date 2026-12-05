-- Allow the expiry schedule to leave drafts and manually archived flyers alone.
create or replace function public.expired_flyer_batch(dry_run boolean, expired_only boolean)
returns table (id uuid, token uuid, paths text[])
language plpgsql security invoker
set search_path = ''
as $$
declare
  limits jsonb := app_private.flyer_limits();
  flyer public.flyers;
  prefix text;
begin
  for flyer in
    select f.* from public.flyers f
    where (
      (f.purge_token is not null and (f.purge_claimed_at is null or f.purge_claimed_at < now() - interval '10 minutes'))
      or (f.purge_token is null and (
        f.deleted_at is not null
        or (f.status = 'draft' and f.updated_at < now() - make_interval(days => (limits ->> 'abandoned_draft_days')::int))
        or (f.status in ('published', 'scheduled', 'unpublished') and
          f.valid_until < now() - make_interval(hours => (limits ->> 'purge_grace_hours')::int))
      ))
    )
    and (not expired_only or (
      f.status in ('published', 'scheduled', 'unpublished')
      and f.valid_until < now() - make_interval(hours => (limits ->> 'purge_grace_hours')::int)
    ))
    order by coalesce(f.purge_claimed_at, f.valid_until, f.updated_at), f.id
    for update skip locked
    limit 12
  loop
    id := flyer.id;
    prefix := 'flyers/' || flyer.city_id || '/' || flyer.supermarket_id || '/' || flyer.id || '/';
    select coalesce(array_agg(distinct path) filter (where path is not null), '{}')
    into paths
    from (
      select file.storage_path as path from public.flyer_files file where file.flyer_id = flyer.id
      union all
      select thumb.value from public.flyer_files file
      cross join lateral jsonb_each_text(file.thumb_paths) thumb where file.flyer_id = flyer.id
      union all
      select object.name from storage.objects object
      where object.bucket_id = 'flyers' and starts_with(object.name, prefix)
    ) as stored;
    if dry_run then token := null;
    else
      token := gen_random_uuid();
      update public.flyers f set purge_token = token, purge_claimed_at = now() where f.id = flyer.id;
      insert into public.daily_stats (
        stat_date, event_type, dimension_key, city_id, entity_id, entity_label, supermarket_name, total
      )
      select (v.created_at at time zone 'America/Sao_Paulo')::date, 'flyer_view',
        'flyer:' || flyer.id, flyer.city_id, flyer.id, flyer.title, max(v.supermarket_name), count(*)
      from public.flyer_views v where v.flyer_id = flyer.id
      group by (v.created_at at time zone 'America/Sao_Paulo')::date
      on conflict (stat_date, event_type, dimension_key)
      do update set total = greatest(public.daily_stats.total, excluded.total);
    end if;
    return next;
  end loop;
end;
$$;

revoke all on function public.expired_flyer_batch(boolean, boolean) from public, anon, authenticated;
grant execute on function public.expired_flyer_batch(boolean, boolean) to service_role;

create or replace function public.expired_flyer_batch(dry_run boolean)
returns table (id uuid, token uuid, paths text[])
language sql security invoker
set search_path = ''
as $$
  select * from public.expired_flyer_batch(dry_run, false);
$$;
