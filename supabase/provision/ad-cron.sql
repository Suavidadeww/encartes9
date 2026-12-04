-- Run as postgres after the advertising migration.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('encarte-close-campaigns', '* * * * *', 'select app_private.close_expired_campaigns()');

