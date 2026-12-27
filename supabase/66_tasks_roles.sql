-- 66_tasks_roles.sql : Tasks are given by module and role (Rafael, Dec 27 2026)
--   A task belongs to a module and goes to a role of that module (Store Manager, Chief of Production, Evaluator...):
--   to everyone with that role (default: people who get the role later get it too) or only to some of them.
--   Store Manager tasks are one per store (each manager sees their store's). Other roles: one per store ticked,
--   or a single one when the task is not about a store; anyone it is for can mark it done.

alter table task_defs add column if not exists role text;
alter table task_defs add column if not exists people text[];            -- null = everyone with the role
update task_defs set role = 'store' where role is null and assignee = 'store_managers';
update task_defs set role = 'evaluator', stores = null where preset = 'scorecard' and not active;
update task_defs set role = 'chief' where preset = 'production_list' and not active;
update task_defs set role = coalesce(role, 'store');
alter table task_defs alter column role set not null;
alter table task_defs alter column assignee drop not null;

-- everyone's role in each module (the same rules as Users & Permissions)
create or replace function task_roles_all() returns table (email text, name text, store_code text, module text, role text)
language sql stable security definer set search_path = public as $$
  with u as (select * from app_users where active and not is_ws_admin),
       g as (select email, module_key from user_modules)
  select u.email, u.name, u.store_code, 'production',
         case when u.is_admin then 'admin' when u.is_production then 'chief' when u.is_driver then 'driver' when u.is_viewer then 'viewer' when u.store_code is not null then 'store' end
    from u where exists (select 1 from g where g.email = u.email and g.module_key = 'production')
  union all
  select u.email, u.name, u.store_code, 'evaluations', coalesce(r.role, case when u.store_code is not null then 'store' end)
    from u left join eval_roles r on r.email = u.email where exists (select 1 from g where g.email = u.email and g.module_key = 'evaluations')
  union all
  select u.email, u.name, u.store_code, 'inventory', coalesce(r.role, case when u.store_code is not null then 'store' end)
    from u left join inv_roles r on r.email = u.email where exists (select 1 from g where g.email = u.email and g.module_key = 'inventory')
  union all
  select u.email, u.name, u.store_code, 'finances', r.role
    from u join fin_roles r on r.email = u.email where exists (select 1 from g where g.email = u.email and g.module_key = 'finances')
$$;
revoke execute on function task_roles_all() from public, anon, authenticated;

-- for the task form: the people in each role of the modules I manage
create or replace function task_roles() returns table (email text, name text, store_code text, module text, role text)
language sql stable security definer set search_path = public as $$
  select * from task_roles_all() r where r.role is not null and task_can_manage(r.module) order by r.module, r.role, coalesce(r.name, r.email)
$$;
grant execute on function task_roles() to authenticated;

-- is this task for me? (st: the store of the item, '' when it is not about a store)
create or replace function task_is_mine(d task_defs, st text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from task_roles_all() r
                  where r.email = me_email() and r.module = d.module and r.role = d.role
                    and (d.people is null or r.email = any(d.people))
                    and (d.role <> 'store' or r.store_code = st))
$$;

create or replace function task_items(p_only_me boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Chicago')::date;
        out jsonb := '[]'; d task_defs; p record; st text; sts text[]; dn record; auto timestamptz; mine boolean;
begin
  for d in select * from task_defs where active order by module, title loop
    if not p_only_me and not task_can_manage(d.module) then continue; end if;
    p := task_period(d, today);
    sts := case when d.role = 'store' or d.stores is not null
                then array(select code from stores where active and (d.stores is null or code = any(d.stores)) order by sort, code)
                else array[''] end;
    foreach st in array sts loop
      mine := task_is_mine(d, st);
      if p_only_me and not mine then continue; end if;
      select done_at, done_by into dn from task_done where def_id = d.id and store_code = st and period_start = p.pstart;
      auto := case when d.preset is not null and st <> '' then task_auto_done(d.preset, st, p.pstart, p.pend) end;
      if d.freq = 'once' and coalesce(dn.done_at, auto) < now() - interval '7 days' then continue; end if;
      out := out || jsonb_build_object('def_id', d.id, 'module', d.module, 'preset', d.preset, 'title', d.title, 'details', d.details,
        'freq', d.freq, 'role', d.role, 'store_code', nullif(st, ''), 'store_name', (select name from stores where code = st),
        'pstart', p.pstart, 'pend', p.pend, 'due', p.due, 'done', coalesce(dn.done_at, auto) is not null,
        'done_at', coalesce(dn.done_at, auto), 'done_by', case when dn.done_at is not null then dn.done_by end, 'auto', dn.done_at is null and auto is not null,
        'overdue', coalesce(dn.done_at, auto) is null and p.due < today, 'mine', mine);
    end loop;
  end loop;
  return out;
end $$;
grant execute on function task_items(boolean) to authenticated;

create or replace function task_mark(p_def bigint, p_store text, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d task_defs; p record; st text := coalesce(p_store, '');
begin
  select * into d from task_defs where id = p_def;
  if d.id is null then raise exception 'Task not found.'; end if;
  if not (task_can_manage(d.module) or task_is_mine(d, st)) then raise exception 'This task is not yours.'; end if;
  p := task_period(d, (now() at time zone 'America/Chicago')::date);
  if p_done then insert into task_done(def_id, store_code, period_start) values (d.id, st, p.pstart) on conflict do nothing;
  else delete from task_done where def_id = d.id and store_code = st and period_start = p.pstart; end if;
end $$;
grant execute on function task_mark(bigint, text, boolean) to authenticated;

drop function if exists task_people();
