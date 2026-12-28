-- 76: recurring expenses (rent, utilities, subscriptions…). A rule keeps the expense fields (store, vendor, category,
-- amount, note) and a schedule: monthly on a day (0 = last day of the month), weekly on a weekday, or yearly on a date.
-- fin_recurring_run() writes each due charge into fin_expenses once (source 'recurring'); it runs every morning and
-- right after a rule is saved. Editing a rule changes the charges still to come, not the ones already written.
create table if not exists fin_recurring (
  id          bigserial primary key,
  store_code  text references stores(code),
  corporate   boolean not null default false,
  vendor      text not null,
  category    text not null,
  amount      numeric(12,2) not null check (amount >= 0),
  note        text,
  freq        text not null check (freq in ('monthly', 'weekly', 'yearly')),
  day         int not null,            -- monthly: 1–31 (0 = last day) · weekly: 0 = Sunday … 6 = Saturday · yearly: day of the month
  month       int,                     -- yearly only: 1–12
  start_on    date not null,
  active      boolean not null default true,
  by_email    text not null default me_email(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table fin_recurring enable row level security;
drop policy if exists fin_read on fin_recurring;  create policy fin_read on fin_recurring for select using (fin_can_read());
drop policy if exists fin_write on fin_recurring; create policy fin_write on fin_recurring for all using (fin_can_edit()) with check (fin_can_edit());

alter table fin_expenses add column if not exists recurring_id bigint references fin_recurring(id) on delete set null;
create unique index if not exists fin_expenses_recurring on fin_expenses(recurring_id, spent_on) where recurring_id is not null;
alter table fin_expenses drop constraint if exists fin_expenses_source_check;
alter table fin_expenses add constraint fin_expenses_source_check check (source in ('manual', 'email', 'card', 'import', 'recurring'));

-- is a rule due on this day?
create or replace function fin_recurring_due(r fin_recurring, d date) returns boolean language sql immutable as $$
  select case r.freq
    when 'weekly' then extract(dow from d)::int = r.day
    when 'monthly' then extract(day from d)::int = case when r.day = 0 or r.day >= extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int
                                                         then extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int else r.day end
    when 'yearly' then extract(month from d)::int = r.month
                   and extract(day from d)::int = least(r.day, extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int)
  end
$$;

-- write the charges that are due up to today (Chicago), for one rule or for all of them; returns how many were written
create or replace function fin_recurring_run(p_id bigint default null) returns int
language plpgsql security definer set search_path = public as $$
declare r fin_recurring; d date; today date := (now() at time zone 'America/Chicago')::date; n int := 0; k int;
begin
  if p_id is not null and not fin_can_edit() then raise exception 'Not allowed'; end if;
  for r in select * from fin_recurring where active and start_on <= today and (p_id is null or id = p_id) loop
    for d in select g::date from generate_series(greatest(r.start_on, today - 400), today, interval '1 day') g loop
      if fin_recurring_due(r, d) then
        insert into fin_expenses(store_code, corporate, spent_on, vendor, category, amount, note, source, recurring_id, by_email)
          values (r.store_code, r.corporate, d, r.vendor, r.category, r.amount, r.note, 'recurring', r.id, r.by_email)
          on conflict do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
    end loop;
  end loop;
  return n;
end $$;
grant execute on function fin_recurring_run(bigint) to authenticated;

-- every morning at 4:10 AM Chicago (10:10 UTC; 9:10 UTC in summer time is still before opening)
select cron.unschedule('fin-recurring') where exists (select 1 from cron.job where jobname = 'fin-recurring');
select cron.schedule('fin-recurring', '10 10 * * *', $job$ select public.fin_recurring_run() $job$);
