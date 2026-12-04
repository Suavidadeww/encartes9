-- Run as postgres after applying the statistics migration.
create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('encarte-analytics-maintenance', '17 6 * * *', 'select app_private.maintain_analytics()');

