-- 67_tasks_schedule.sql : the period and the due days of a task (Rafael, Dec 27 2026)
--   Period: once · daily · weekly · monthly. Weekly: one or more days of the week (1 = Monday … 7 = Sunday).
--   Monthly: one or more days of the month (0 = the last day of the month).
--   Each due day is one occurrence; it covers the days since the previous due day. The list shows the current
--   occurrence and, if it was not done, the previous one (overdue).
alter table task_defs add column if not exists weekdays int[];
alter table task_defs add column if not exists monthdays int[];
update task_defs set weekdays = array[weekday] where weekdays is null;
update task_defs set monthdays = array[monthday] where monthdays is null;
alter table task_defs alter column weekdays set default '{1}';
alter table task_defs alter column monthdays set default '{1}';

-- the due days of a task between two dates
create or replace function task_dues(d task_defs, p_from date, p_to date) returns setof date
language sql immutable as $$
  select g::date from generate_series(p_from, p_to, interval '1 day') g
   where case d.freq
     when 'daily' then true
     when 'weekly' then extract(isodow from g)::int = any(coalesce(d.weekdays, array[d.weekday]))
     when 'monthly' then extract(day from g)::int = any(coalesce(d.monthdays, array[d.monthday]))
                     or (0 = any(coalesce(d.monthdays, '{}')) and g::date = (date_trunc('month', g) + interval '1 month')::date - 1)
                     or (extract(day from g)::int = extract(day from (date_trunc('month', g) + interval '1 month')::date - 1)::int  -- a 31 in a 30-day month: its last day
                         and exists (select 1 from unnest(coalesce(d.monthdays, array[d.monthday])) x where x > extract(day from g)::int))
     else g::date = d.due_on end
$$;

-- the occurrences to show: the current one (next due day, today included) and the previous one
create or replace function task_occ(d task_defs, today date)
returns table (pstart date, pend date, due date, kind text)
language plpgsql stable as $$
declare cur date; prev date; prev2 date;
begin
  if d.freq = 'once' then
    return query select d.due_on, d.due_on, d.due_on, 'current'; return;
  end if;
  select min(x) into cur from task_dues(d, today, today + 62) x;
  select max(x) into prev from task_dues(d, today - 62, today - 1) x;
  if prev is not null then
    select max(x) into prev2 from task_dues(d, today - 124, prev - 1) x;
    return query select coalesce(prev2 + 1, prev), prev, prev, 'previous';
  end if;
  if cur is not null then
    return query select coalesce(prev + 1, cur), cur, cur, 'current';
  end if;
end $$;

create or replace function task_items(p_only_me boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Chicago')::date;
        out jsonb := '[]'; d task_defs; o record; st text; sts text[]; dn record; auto timestamptz; mine boolean; isdone boolean;
begin
  for d in select * from task_defs where active order by module, title loop
    if not p_only_me and not task_can_manage(d.module) then continue; end if;
    sts := case when d.role = 'store' or d.stores is not null
                then array(select code from stores where active and (d.stores is null or code = any(d.stores)) order by sort, code)
                else array[''] end;
    foreach st in array sts loop
      mine := task_is_mine(d, st);
      if p_only_me and not mine then continue; end if;
      for o in select * from task_occ(d, today) loop
        select done_at, done_by into dn from task_done where def_id = d.id and store_code = st and period_start = o.pstart;
        auto := case when d.preset is not null and st <> '' then task_auto_done(d.preset, st, o.pstart, o.pend) end;
        isdone := coalesce(dn.done_at, auto) is not null;
        if o.kind = 'previous' and isdone then continue; end if;                      -- the previous one only when it was missed
        if d.freq = 'once' and coalesce(dn.done_at, auto) < now() - interval '7 days' then continue; end if;
        out := out || jsonb_build_object('def_id', d.id, 'module', d.module, 'preset', d.preset, 'title', d.title, 'details', d.details,
          'freq', d.freq, 'role', d.role, 'store_code', nullif(st, ''), 'store_name', (select name from stores where code = st),
          'pstart', o.pstart, 'pend', o.pend, 'due', o.due, 'done', isdone,
          'done_at', coalesce(dn.done_at, auto), 'done_by', case when dn.done_at is not null then dn.done_by end, 'auto', dn.done_at is null and auto is not null,
          'overdue', not isdone and o.due < today, 'mine', mine);
      end loop;
    end loop;
  end loop;
  return out;
end $$;
grant execute on function task_items(boolean) to authenticated;

-- mark one occurrence done (or not); p_start: its first day, as task_items gives it
drop function if exists task_mark(bigint, text, boolean);
create or replace function task_mark(p_def bigint, p_store text, p_start date, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d task_defs; st text := coalesce(p_store, '');
begin
  select * into d from task_defs where id = p_def;
  if d.id is null then raise exception 'Task not found.'; end if;
  if not (task_can_manage(d.module) or task_is_mine(d, st)) then raise exception 'This task is not yours.'; end if;
  if p_done then insert into task_done(def_id, store_code, period_start) values (d.id, st, p_start) on conflict do nothing;
  else delete from task_done where def_id = d.id and store_code = st and period_start = p_start; end if;
end $$;
grant execute on function task_mark(bigint, text, date, boolean) to authenticated;
