-- 65_tasks.sql : Tasks (Rafael, Dec 27 2026)
-- Recurring and one-off tasks, by module, for store managers or for a person.
--   * Who manages a module's tasks: that module's Admin; the master account manages all of them.
--   * Preset tasks come built in (weekly inventory count, spice order, monthly scorecard, production list):
--     the admin picks who, how often, which stores, and turns them on or off.
--     Some presets mark themselves done when the portal sees the work (an inventory count submitted, an order placed,
--     a scorecard submitted). The rest are marked done by hand.
--   * Each person sees their own tasks (menu "Tasks", with a count of what is still open, and on the Desktop).

create table if not exists task_defs (
  id          bigserial primary key,
  module      text not null check (module in ('production','evaluations','inventory','finances','general')),
  preset      text unique,                      -- inv_count · spice_order · scorecard · production_list (null = custom)
  title       text not null,
  details     text,
  assignee    text not null default 'store_managers',   -- 'store_managers' or a person's e-mail
  stores      text[],                           -- null = every active store
  freq        text not null default 'weekly' check (freq in ('once','daily','weekly','monthly')),
  weekday     int not null default 1 check (weekday between 1 and 7),    -- weekly: due day (1 = Monday)
  monthday    int not null default 1 check (monthday between 1 and 31),  -- monthly: due day
  due_on      date,                             -- once: the due date
  active      boolean not null default true,
  created_by  text not null default me_email(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create table if not exists task_done (
  id           bigserial primary key,
  def_id       bigint not null references task_defs(id) on delete cascade,
  store_code   text not null default '',        -- '' = not a store task
  period_start date not null,
  done_by      text not null default me_email(),
  done_at      timestamptz not null default now(),
  unique (def_id, store_code, period_start)
);

create or replace function task_can_manage(m text) returns boolean
language sql stable security definer set search_path = public as $$
  select is_master() or case m
    when 'production'  then is_admin()
    when 'evaluations' then coalesce(eval_role() = 'admin', false)
    when 'inventory'   then coalesce(inv_role() = 'admin', false)
    when 'finances'    then fin_can_edit()
    else false end
$$;
grant execute on function task_can_manage(text) to authenticated;

alter table task_defs enable row level security;
drop policy if exists t_read on task_defs;  create policy t_read on task_defs for select using (auth.role() = 'authenticated');
drop policy if exists t_write on task_defs; create policy t_write on task_defs for all using (task_can_manage(module)) with check (task_can_manage(module));
alter table task_done enable row level security;
drop policy if exists t_read on task_done;  create policy t_read on task_done for select using (auth.role() = 'authenticated');
-- marked done / undone only through task_mark()

-- the current period of a task: start, end and due day (Chicago dates)
create or replace function task_period(d task_defs, today date, out pstart date, out pend date, out due date)
language plpgsql immutable as $$
begin
  if d.freq = 'daily' then pstart := today; pend := today; due := today;
  elsif d.freq = 'weekly' then pstart := date_trunc('week', today)::date; pend := pstart + 6; due := pstart + d.weekday - 1;
  elsif d.freq = 'monthly' then pstart := date_trunc('month', today)::date; pend := (pstart + interval '1 month')::date - 1;
        due := least(pstart + d.monthday - 1, pend);
  else pstart := coalesce(d.due_on, today); pend := pstart; due := pstart;
  end if;
end $$;

-- presets the portal can check by itself
create or replace function task_auto_done(p_preset text, p_store text, p_from date, p_to date) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case p_preset
    when 'inv_count' then (select max(created_at) from inv_submissions where store_code = p_store
                            and (created_at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'spice_order' then (select max(placed_at) from orders where store_code = p_store and cancelled_at is null
                            and (placed_at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'scorecard' then (select max(submitted_at) from evaluations where store_code = p_store and status = 'submitted'
                            and eval_date between p_from and p_to)
    end
$$;

-- every task item of the current period (one per task and store; a person's task with no stores is one item)
create or replace function task_items(p_only_me boolean) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Chicago')::date; me text := me_email(); mystore text := my_store();
        out jsonb := '[]'; d task_defs; p record; st text; sts text[]; dn record; auto timestamptz; mine boolean;
begin
  for d in select * from task_defs where active order by module, title loop
    if not p_only_me and not task_can_manage(d.module) then continue; end if;
    p := task_period(d, today);
    sts := case when d.assignee = 'store_managers' or d.stores is not null
                then array(select code from stores where active and (d.stores is null or code = any(d.stores)) order by sort, code)
                else array[''] end;
    foreach st in array sts loop
      mine := coalesce((d.assignee = 'store_managers' and st = mystore) or d.assignee = me, false);
      if p_only_me and not mine then continue; end if;
      select done_at, done_by into dn from task_done where def_id = d.id and store_code = st and period_start = p.pstart;
      auto := case when d.preset is not null and st <> '' then task_auto_done(d.preset, st, p.pstart, p.pend) end;
      -- a one-off task stays on the list for a week after it is done
      if d.freq = 'once' and coalesce(dn.done_at, auto) < now() - interval '7 days' then continue; end if;
      out := out || jsonb_build_object('def_id', d.id, 'module', d.module, 'preset', d.preset, 'title', d.title, 'details', d.details,
        'freq', d.freq, 'assignee', d.assignee, 'store_code', nullif(st, ''), 'store_name', (select name from stores where code = st),
        'pstart', p.pstart, 'pend', p.pend, 'due', p.due, 'done', coalesce(dn.done_at, auto) is not null,
        'done_at', coalesce(dn.done_at, auto), 'done_by', case when dn.done_at is not null then dn.done_by end, 'auto', dn.done_at is null and auto is not null,
        'overdue', coalesce(dn.done_at, auto) is null and p.due < today, 'mine', mine);
    end loop;
  end loop;
  return out;
end $$;
grant execute on function task_items(boolean) to authenticated;

-- mark a task done (or not done) for its current period: the person it is for, or a manager of its module
create or replace function task_mark(p_def bigint, p_store text, p_done boolean) returns void
language plpgsql security definer set search_path = public as $$
declare d task_defs; p record; st text := coalesce(p_store, '');
begin
  select * into d from task_defs where id = p_def;
  if d.id is null then raise exception 'Task not found.'; end if;
  if not (task_can_manage(d.module) or d.assignee = me_email() or (d.assignee = 'store_managers' and st = coalesce(my_store(), '-')))
    then raise exception 'This task is not yours.'; end if;
  p := task_period(d, (now() at time zone 'America/Chicago')::date);
  if p_done then insert into task_done(def_id, store_code, period_start) values (d.id, st, p.pstart) on conflict do nothing;
  else delete from task_done where def_id = d.id and store_code = st and period_start = p.pstart; end if;
end $$;
grant execute on function task_mark(bigint, text, boolean) to authenticated;

-- the presets (off until an admin sets them up)
insert into task_defs (module, preset, title, details, assignee, freq, weekday, monthday, active) values
  ('inventory',   'inv_count',       'Weekly inventory count', 'Count the store and submit the order in Store Inventory. Marks itself done when the count is submitted.', 'store_managers', 'weekly', 1, 1, false),
  ('production',  'spice_order',     'Order spices & sauces',  'Place the spice & sauce order in Production & Supply. Marks itself done when the order is placed.', 'store_managers', 'weekly', 1, 1, false),
  ('evaluations', 'scorecard',       'Monthly store scorecard', 'Score each store in Evaluations. Marks itself done when the scorecard is submitted.', 'store_managers', 'monthly', 1, 25, false),
  ('production',  'production_list', 'Check the production list', 'Go through the Production List and mark what was made.', 'store_managers', 'daily', 1, 1, false)
on conflict (preset) do nothing;

-- people a task can be given to (for the admins who manage tasks; app_users is master-only)
create or replace function task_people() returns table (email text, name text, store_code text)
language sql stable security definer set search_path = public as $$
  select u.email, u.name, u.store_code from app_users u
   where u.active and (task_can_manage('production') or task_can_manage('evaluations') or task_can_manage('inventory') or task_can_manage('finances'))
   order by coalesce(u.name, u.email)
$$;
grant execute on function task_people() to authenticated;
