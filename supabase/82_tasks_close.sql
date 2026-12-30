-- 82: a task that is done stays on the list of whoever assigned it (Done, when and by whom) until they close it
-- (Close task) or send it back (Reopen). Closed one-time tasks are kept for the record (closed_at, closed_by).
alter table task_defs add column if not exists closed_at timestamptz, add column if not exists closed_by text;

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
        auto := case when d.preset is not null then task_auto_done(d.preset, st, o.pstart, o.pend) end;
        isdone := coalesce(dn.done_at, auto) is not null;
        if o.kind = 'previous' and isdone then continue; end if;
        -- a done one-time task: the people it went to stop seeing it after 7 days; whoever assigned it sees it until they close it
        if d.freq = 'once' and p_only_me and coalesce(dn.done_at, auto) < now() - interval '7 days' then continue; end if;
        out := out || jsonb_build_object('def_id', d.id, 'module', d.module, 'preset', d.preset, 'title', d.title, 'details', d.details,
          'freq', d.freq, 'role', d.role, 'people', d.people, 'created_by', d.created_by, 'store_code', nullif(st, ''), 'store_name', (select name from stores where code = st),
          'pstart', o.pstart, 'pend', o.pend, 'due', o.due, 'done', isdone, 'manual', d.preset is null or d.preset in ('schedule','cash_deposit'),
          'done_at', coalesce(dn.done_at, auto), 'done_by', case when dn.done_at is not null then dn.done_by end, 'auto', dn.done_at is null and auto is not null,
          'overdue', not isdone and o.due < today, 'mine', mine);
      end loop;
    end loop;
  end loop;
  return out;
end $$;
grant execute on function task_items(boolean) to authenticated;

-- one-time tasks done more than 7 days ago were already gone from every list: close them
update task_defs d set active = false, closed_at = now(), closed_by = 'auto: done before closing existed'
 where d.freq = 'once' and d.active and d.role = 'person'
   and exists (select 1 from task_done t where t.def_id = d.id and t.done_at < now() - interval '7 days');
