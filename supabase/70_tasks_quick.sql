-- 70_tasks_quick.sql : Quick Task and "Assigned by me" (Rafael, Dec 27 2026)
--   Quick Task: something for today / tomorrow / a date, sent straight to people (role 'person', people = who).
--   Management (any module Admin, and the master) sends them and manages General Tasks.
--   task_items now says who set each task, so management sees what they assigned and whether it is done.

create or replace function task_can_manage(m text) returns boolean
language sql stable security definer set search_path = public as $$
  select is_master() or case m
    when 'production'  then is_admin()
    when 'evaluations' then coalesce(eval_role() = 'admin', false)
    when 'inventory'   then coalesce(inv_role() = 'admin', false)
    when 'finances'    then fin_can_edit()
    when 'general'     then is_admin() or coalesce(eval_role() = 'admin', false) or coalesce(inv_role() = 'admin', false) or fin_can_edit()
    else false end
$$;

create or replace function task_is_mine(d task_defs, st text) returns boolean
language sql stable security definer set search_path = public as $$
  select case when d.role = 'person' then me_email() = any(coalesce(d.people, '{}'))
         else exists (select 1 from task_roles_all() r
                  where r.email = me_email() and (d.people is null or r.email = any(d.people))
                    and case when d.role = 'store' then r.role = 'store' and r.store_code = st
                             else r.module = d.module and r.role = d.role end) end
$$;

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
        if d.freq = 'once' and coalesce(dn.done_at, auto) < now() - interval '7 days' then continue; end if;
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
