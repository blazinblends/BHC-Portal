-- 68_tasks_presets.sql : the built-in tasks of each role (Rafael, Dec 27 2026)
--   Tasks is where management assigns work and where people get told; nobody has to come and tick anything:
--   a built-in task closes by itself when the portal sees the work done. Only tasks the portal cannot see
--   (the schedule, the cash deposit, custom tasks) are marked by hand.
--   Store Manager tasks are one role across the modules: a store manager is whoever runs a store in any module.

-- every store manager (any module), and Store Manager tasks match on the store only
create or replace function task_is_mine(d task_defs, st text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from task_roles_all() r
                  where r.email = me_email() and (d.people is null or r.email = any(d.people))
                    and case when d.role = 'store' then r.role = 'store' and r.store_code = st
                             else r.module = d.module and r.role = d.role end)
$$;

-- what the portal can see by itself (p_store '' for tasks that are not about a store)
create or replace function task_auto_done(p_preset text, p_store text, p_from date, p_to date) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case p_preset
    -- Store Manager
    when 'inv_count' then (select max(created_at) from inv_submissions where store_code = p_store
                            and (created_at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'spice_order' then (select max(placed_at) from orders where store_code = p_store and cancelled_at is null
                            and (placed_at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'scorecard_review' then (select max(ack_at) from evaluations where store_code = p_store and status = 'submitted'
                            and (ack_at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'team_reviews' then (   -- every active employee of the store reviewed for the month of the due day
        select case when count(*) filter (where r.id is null) = 0 and count(*) > 0 then max(r.updated_at) end
          from employees e left join employee_reviews r on r.employee_guid = e.guid and r.store_code = p_store
                                                     and r.month = date_trunc('month', p_to)::date
         where e.store_code = p_store and e.active)
    -- Evaluator
    when 'scorecard' then (select max(submitted_at) from evaluations where store_code = p_store and status = 'submitted'
                            and eval_date between p_from and p_to)
    -- Chief of Production
    when 'ingredient_count' then (select max(counted_at) from ingredient_stock
                            where (counted_at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'product_count' then (select max(at) from stock_moves where reason = 'count'
                            and (at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'production_list' then (select max(at) from production_batches
                            where (at at time zone 'America/Chicago')::date between p_from and p_to)
    when 'prepare_orders' then (   -- nothing placed by the due day is still waiting to be prepared
        select case when not exists (select 1 from orders where status = 'Submitted' and cancelled_at is null
                                      and (placed_at at time zone 'America/Chicago')::date <= p_to)
                    then coalesce((select max(prepared_at) from orders where (prepared_at at time zone 'America/Chicago')::date between p_from and p_to), p_from::timestamp at time zone 'America/Chicago') end)
    when 'load_shipment' then (    -- nothing prepared by the due day is still waiting to ship
        select case when not exists (select 1 from orders where status = 'Prepared' and cancelled_at is null
                                      and (prepared_at at time zone 'America/Chicago')::date <= p_to)
                    then coalesce((select max(shipped_at) from orders where (shipped_at at time zone 'America/Chicago')::date between p_from and p_to), p_from::timestamp at time zone 'America/Chicago') end)
    end
$$;

-- task_items: the auto check also for tasks that are not about a store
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
          'freq', d.freq, 'role', d.role, 'store_code', nullif(st, ''), 'store_name', (select name from stores where code = st),
          'pstart', o.pstart, 'pend', o.pend, 'due', o.due, 'done', isdone, 'manual', d.preset is null or d.preset in ('schedule','cash_deposit'),
          'done_at', coalesce(dn.done_at, auto), 'done_by', case when dn.done_at is not null then dn.done_by end, 'auto', dn.done_at is null and auto is not null,
          'overdue', not isdone and o.due < today, 'mine', mine);
      end loop;
    end loop;
  end loop;
  return out;
end $$;
grant execute on function task_items(boolean) to authenticated;

-- the built-in tasks (off until management turns them on)
update task_defs set title = 'Run the production list', details = 'Make what the Production List asks for. Closes by itself when the batches are recorded.', freq = 'daily' where preset = 'production_list';
insert into task_defs (module, preset, title, details, role, freq, weekdays, monthdays, weekday, monthday, active) values
  ('general',     'schedule',         'Make next week''s schedule', 'Build and publish next week''s schedule in Toast. Mark it done when it is published.', 'store', 'weekly', '{4}', '{1}', 4, 1, false),
  ('general',     'cash_deposit',     'Cash deposit', 'Take the day''s cash to the bank. Mark it done once deposited.', 'store', 'daily', '{1}', '{1}', 1, 1, false),
  ('evaluations', 'scorecard_review', 'Review your store scorecard', 'Read the month''s scorecard and leave your comment in Evaluations. Closes by itself when you mark it read.', 'store', 'monthly', '{1}', '{0}', 1, 1, false),
  ('evaluations', 'team_reviews',     'Evaluate your employees', 'Review every employee of your store for the month in Team. Closes by itself when all are reviewed.', 'store', 'monthly', '{1}', '{28}', 1, 28, false),
  ('production',  'ingredient_count', 'Count the ingredients', 'Count the ingredient stock in Production & Supply. Closes by itself when the count is saved.', 'chief', 'weekly', '{1}', '{1}', 1, 1, false),
  ('production',  'product_count',    'Count what was produced', 'Count the finished products (Production Stock). Closes by itself when the count is saved.', 'chief', 'weekly', '{1}', '{1}', 1, 1, false),
  ('production',  'prepare_orders',   'Prepare the orders', 'Prepare every order that came in. Closes by itself when none is left waiting.', 'chief', 'daily', '{1}', '{1}', 1, 1, false),
  ('production',  'load_shipment',    'Load the shipment', 'Load and ship every prepared order. Closes by itself when none is left waiting.', 'chief', 'daily', '{1}', '{1}', 1, 1, false)
on conflict (preset) do nothing;
