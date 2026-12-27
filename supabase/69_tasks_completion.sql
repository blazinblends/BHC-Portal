-- 69_tasks_completion.sql : how well tasks are being done (Tasks › Completion)
-- For every due day in the range of the tasks I manage: was it done, and was it done by the due day.
create or replace function task_completion(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare d task_defs; st text; sts text[]; dd date; prev date; ws date; dn timestamptz; auto timestamptz; dt timestamptz; nx date;
        out jsonb := '[]'; n int; ok int; ontime int; today date := (now() at time zone 'America/Chicago')::date;
begin
  if p_to - p_from > 93 then raise exception 'Choose 3 months or less.'; end if;
  p_to := least(p_to, today);
  for d in select * from task_defs where active and task_can_manage(module) loop
    sts := case when d.role = 'store' or d.stores is not null
                then array(select code from stores where active and (d.stores is null or code = any(d.stores)) order by sort, code)
                else array[''] end;
    foreach st in array sts loop
      n := 0; ok := 0; ontime := 0;
      select max(x) into prev from task_dues(d, p_from - 62, p_from - 1) x;
      for dd in select x from task_dues(d, p_from, p_to) x order by 1 loop
        ws := coalesce(prev + 1, dd);
        if d.freq = 'once' then ws := dd; end if;
        select done_at into dn from task_done where def_id = d.id and store_code = st and period_start = ws;
        select min(x) into nx from task_dues(d, dd + 1, dd + 62) x;   -- done late still counts as done, until the next one
        auto := case when d.preset is not null then task_auto_done(d.preset, st, ws, least(coalesce(nx - 1, today), today)) end;
        dt := coalesce(dn, auto);
        if dd < today or dt is not null then        -- today's not done yet: not counted against them
          n := n + 1;
          if dt is not null then ok := ok + 1; if (dt at time zone 'America/Chicago')::date <= dd then ontime := ontime + 1; end if; end if;
        end if;
        prev := dd;
      end loop;
      if n > 0 then
        out := out || jsonb_build_object('def_id', d.id, 'title', d.title, 'module', d.module, 'role', d.role, 'store_code', nullif(st, ''),
          'store_name', (select name from stores where code = st), 'due', n, 'done', ok, 'on_time', ontime);
      end if;
    end loop;
  end loop;
  return out;
end $$;
grant execute on function task_completion(date, date) to authenticated;
