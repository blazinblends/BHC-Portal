-- 72_push.sql : task reminders as phone notifications (web push), Dec 27 2026
--   Each person turns them on once per phone (portal opened from its home-screen icon) → push_subs.
--   Every 5 minutes the task-push function asks push_due() what to send: each open task once when it shows up
--   (a new day's occurrence counts as new) and once more when it goes overdue. Only between 7 AM and 9 PM Chicago time;
--   what comes up at night waits for the morning. More than 3 at once for one person go as one summary.

create table if not exists push_subs (
  endpoint    text primary key,
  email       text not null,
  p256dh      text not null,
  auth        text not null,
  agent       text,
  created_at  timestamptz not null default now()
);
create index if not exists push_subs_email on push_subs(email);
alter table push_subs enable row level security;
drop policy if exists own on push_subs;
create policy own on push_subs for all using (email = me_email()) with check (email = me_email());

-- the server's keys: only the database and the function (service role) read them
create table if not exists push_config (id int primary key default 1 check (id = 1), public_key text not null, private_key text not null, subject text not null);
alter table push_config enable row level security;

create or replace function push_public_key() returns text
language sql stable security definer set search_path = public as $$ select public_key from push_config where id = 1 $$;
grant execute on function push_public_key() to authenticated;

-- what was already sent, so nothing goes twice
create table if not exists push_sent (
  email text not null, def_id bigint not null, store_code text not null default '', pstart date not null, kind text not null,
  sent_at timestamptz not null default now(),
  primary key (email, def_id, store_code, pstart, kind)
);
alter table push_sent enable row level security;

-- one row per person to notify: title, body and the page to open. Marks them as sent.
create or replace function push_due() returns table(email text, title text, body text, url text)
language plpgsql volatile security definer set search_path = public as $$
declare e text; items jsonb; it jsonb; fresh jsonb; k text; n int; hr int := extract(hour from now() at time zone 'America/Chicago');
begin
  if hr < 7 or hr >= 21 then return; end if;
  for e in select distinct s.email from push_subs s join app_users u on u.email = s.email and u.active loop
    perform set_config('request.jwt.claims', jsonb_build_object('email', e, 'role', 'authenticated')::text, true);
    items := task_items(true);
    fresh := '[]';
    for it in select * from jsonb_array_elements(items) loop
      if (it->>'done')::boolean then continue; end if;
      k := case when (it->>'overdue')::boolean then 'late' else 'new' end;
      insert into push_sent(email, def_id, store_code, pstart, kind)
        values (e, (it->>'def_id')::bigint, coalesce(it->>'store_code', ''), (it->>'pstart')::date, k)
        on conflict do nothing;
      if found then fresh := fresh || jsonb_build_object('t', it->>'title', 's', it->>'store_name', 'k', k); end if;
    end loop;
    n := jsonb_array_length(fresh);
    if n = 0 then continue; end if;
    if n > 3 then
      email := e; title := 'You have ' || n || ' tasks';
      body := (select string_agg(x->>'t', ' · ') from (select x from jsonb_array_elements(fresh) x limit 4) q) || ' …';
      url := '/#tasks'; return next;
    else
      for it in select * from jsonb_array_elements(fresh) loop
        email := e;
        title := case when it->>'k' = 'late' then 'Overdue: ' else 'New task: ' end || (it->>'t');
        body := coalesce(it->>'s', '') || case when it->>'k' = 'late' then case when it->>'s' is null then '' else ' · ' end || 'It is past due. Open the portal to finish it.' else '' end;
        url := '/'; return next;
      end loop;
    end if;
  end loop;
  perform set_config('request.jwt.claims', '', true);
  delete from push_sent where sent_at < now() - interval '60 days';
end $$;
revoke execute on function push_due() from public, anon, authenticated;

insert into cron_keys(name) values ('push') on conflict do nothing;
select cron.unschedule('task-push') where exists (select 1 from cron.job where jobname = 'task-push');
select cron.schedule('task-push', '*/5 * * * *', $job$
  select net.http_post(
    url := 'https://exomhvocdvamrstfjxtd.supabase.co/functions/v1/task-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select key from public.cron_keys where name = 'push')),
    body := '{"action":"send"}'::jsonb,
    timeout_milliseconds := 60000)
$job$);
