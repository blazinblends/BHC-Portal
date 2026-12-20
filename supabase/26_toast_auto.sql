-- 26_toast_auto.sql : bring Toast data automatically (no one needs the portal open)
-- Every 5 minutes Supabase calls toast-sync "catchup": each closed day is brought once after 4 AM,
-- plus the past days the coming week's forecasts use. When everything is there, the call does nothing.
create extension if not exists pg_net;
create extension if not exists pg_cron;

-- internal key the job uses to call the function; only the database can read it (no policies)
create table if not exists cron_keys (name text primary key, key text not null default gen_random_uuid()::text);
alter table cron_keys enable row level security;
insert into cron_keys(name) values ('toast') on conflict do nothing;

select cron.unschedule('toast-catchup') where exists (select 1 from cron.job where jobname = 'toast-catchup');
select cron.schedule('toast-catchup', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://exomhvocdvamrstfjxtd.supabase.co/functions/v1/toast-sync',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select key from public.cron_keys where name = 'toast')),
    body := '{"action":"catchup"}'::jsonb,
    timeout_milliseconds := 150000)
$job$);
