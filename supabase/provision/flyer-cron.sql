-- Run as postgres after deploying the purge function and provisioning both named Vault secrets.
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'encarte_project_url')
    or not exists (select 1 from vault.decrypted_secrets where name = 'encarte_purge_secret') then
    raise exception 'Provision both Encarte Vault secrets before scheduling cron.';
  end if;
end;
$$;

select cron.schedule('encarte-publish-due', '* * * * *', 'select app_private.publish_due_flyers()');

select cron.schedule('encarte-purge-expired', '7 * * * *', $job$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name = 'encarte_project_url'), '/') ||
      '/functions/v1/purge-expired-flyers',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-encarte-job-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'encarte_purge_secret')),
    body := '{"mode":"expired"}'::jsonb,
    timeout_milliseconds := 60000
  );
$job$);

select cron.schedule('encarte-purge-orphans', '37 6 * * 0', $job$
  select net.http_post(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name = 'encarte_project_url'), '/') ||
      '/functions/v1/purge-expired-flyers',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-encarte-job-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'encarte_purge_secret')),
    body := '{"mode":"orphans"}'::jsonb,
    timeout_milliseconds := 60000
  );
$job$);
