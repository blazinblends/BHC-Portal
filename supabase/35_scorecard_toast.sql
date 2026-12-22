-- 35_scorecard_toast.sql : the store scorecard takes Labor % and Speed of Service from Toast.
-- Labor % = labor cost ÷ net sales of the period (as Toast reports it), still editable.
-- Speed of Service becomes a fixed aspect measured on time: average ticket time of all orders and of drive-thru orders,
-- each against its goal; loses points per 30 seconds over. Goals, points and weight are set in the scorecard settings.

alter table eval_aspects drop constraint if exists eval_aspects_kind;
alter table eval_aspects add constraint eval_aspects_kind check (kind in ('deviations','metric','speed'));
alter table eval_aspects add column if not exists target2 numeric;          -- speed: drive-thru goal in seconds (target = all orders)
alter table evaluation_scores add column if not exists target2 numeric;
alter table evaluation_scores add column if not exists actual2 numeric;     -- speed: drive-thru average in seconds (actual = all orders)
alter table evaluation_scores add column if not exists source jsonb;        -- what Toast gave: days, orders, sales…

update eval_aspects set kind = 'speed', locked = true, active = true, target = 480, target2 = 420, pts_per_unit = 1,
  description = 'Average ticket time for the period from Toast (order sent to the kitchen → marked ready on the kitchen screen): all orders and drive-thru orders, each against its goal. At or under the goal = 10; loses points for every 30 seconds over.'
 where name = 'Speed of Service';
update eval_aspects set description = 'Labor cost as % of net sales for the period, from Toast (hours × wage in Toast, overtime × 1.5). At or below target = 10; loses points for every 1% over.'
 where name = 'Labor %';

-- fixed aspects: only goals, points and weight change
create or replace function eval_aspects_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and old.locked then raise exception '% is fixed on the scorecard and can''t be removed.', old.name; end if;
  if tg_op = 'UPDATE' and old.locked and (not new.active or new.kind <> old.kind or not new.locked) then
    raise exception '% is fixed on the scorecard: you can change its goals, points and weight only.', old.name; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- score of one aspect (0–10)
create or replace function eval_line_score2(p_kind text, p_target numeric, p_pts numeric, p_actual numeric, p_dev jsonb, p_target2 numeric, p_actual2 numeric)
returns numeric language sql immutable as $$
  select case
    when p_kind = 'metric' then
      case when p_actual is null then null else greatest(0, least(10, 10 - greatest(0, p_actual - p_target) * p_pts)) end
    when p_kind = 'speed' then
      case when p_actual is null then null
           when p_actual2 is null then greatest(0, least(10, 10 - greatest(0, p_actual - p_target) / 30 * p_pts))
           else (greatest(0, least(10, 10 - greatest(0, p_actual - p_target) / 30 * p_pts))
               + greatest(0, least(10, 10 - greatest(0, p_actual2 - p_target2) / 30 * p_pts))) / 2 end
    else greatest(0, 10 - jsonb_array_length(coalesce(p_dev, '[]'::jsonb)) * p_pts) end
$$;

create or replace function start_evaluation(p_store text, p_date date, p_manager text, p_from date default null, p_to date default null)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint; v_today date := (now() at time zone 'America/Chicago')::date;
begin
  if not eval_can_score() then raise exception 'Only evaluators can start a scorecard.'; end if;
  if p_from is null or p_to is null then raise exception 'Choose the evaluation period.'; end if;
  if p_from > p_to then raise exception 'The period starts after it ends.'; end if;
  if p_to > v_today then raise exception 'The period can''t end after today: a month is evaluated once it is over.'; end if;
  insert into evaluations(store_code, eval_date, manager_name, evaluator_email, evaluator_name, period_start, period_end)
  values (p_store, coalesce(p_date, v_today), nullif(trim(p_manager), ''), me_email(),
          (select name from app_users where email = me_email()), p_from, p_to)
  returning id into v_id;
  insert into evaluation_scores(evaluation_id, aspect_id, aspect_name, description, weight, sort, kind, target, target2, pts_per_unit, period)
  select v_id, id, name, description, weight, sort, kind, target, target2, pts_per_unit,
         case when kind = 'metric' then to_char(p_from, 'YYYY-MM') end
    from eval_aspects where active;
  return v_id;
end $$;
grant execute on function start_evaluation(text, date, text, date, date) to authenticated;

create or replace function submit_evaluation(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare e evaluations; v_missing text; v_pct numeric;
begin
  select * into e from evaluations where id = p_id;
  if not found then raise exception 'Scorecard not found.'; end if;
  if e.status <> 'draft' then raise exception 'This scorecard was already submitted.'; end if;
  if not (eval_is_admin() or (eval_can_score() and e.evaluator_email = me_email())) then raise exception 'Only its evaluator or an admin can submit it.'; end if;
  if e.period_start is null or e.period_end is null then raise exception 'Choose the evaluation period.'; end if;
  if e.period_end > (now() at time zone 'America/Chicago')::date then raise exception 'The period hasn''t ended yet.'; end if;
  select string_agg(aspect_name, ', ' order by sort) into v_missing from evaluation_scores
   where evaluation_id = p_id and ((kind in ('metric','speed') and actual is null) or (kind = 'deviations' and not checked and jsonb_array_length(deviations) = 0));
  if v_missing is not null then raise exception 'Still to review: %', v_missing; end if;
  update evaluation_scores set score = eval_line_score2(kind, target, pts_per_unit, actual, deviations, target2, actual2) where evaluation_id = p_id;
  select sum(score * weight) / 10 into v_pct from evaluation_scores where evaluation_id = p_id;
  update evaluations set status = 'submitted', submitted_at = now(), total_pct = round(v_pct, 1), total = round(v_pct / 10, 2) where id = p_id;
  perform eval_log(p_id, case when exists (select 1 from evaluation_log where evaluation_id = p_id and action = 'reopened') then 'resubmitted' else 'submitted' end,
                   round(v_pct, 1), null);
end $$;
grant execute on function submit_evaluation(bigint) to authenticated;

-- the period's numbers from Toast, for evaluators (the Toast tables themselves stay master-only)
create or replace function eval_toast_period(p_store text, p_from date, p_to date)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not (eval_can_score() or eval_is_admin()) then null else jsonb_build_object(
    'days', (p_to - p_from) + 1,
    'days_loaded', (select count(*) from toast_daily where store_code = p_store and business_date between p_from and p_to and net_sales is not null),
    'net_sales', (select round(sum(net_sales), 2) from toast_daily where store_code = p_store and business_date between p_from and p_to),
    'labor_cost', (select round(sum(labor_cost), 2) from toast_daily where store_code = p_store and business_date between p_from and p_to),
    'labor_pct', (select round(100 * sum(labor_cost) / nullif(sum(net_sales) filter (where labor_cost is not null), 0), 1)
                    from toast_daily where store_code = p_store and business_date between p_from and p_to),
    'orders', (select count(*) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0),
    'avg_sec', (select round(avg(seconds)) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0),
    'dt_orders', (select count(*) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0 and dining_option ilike '%drive%'),
    'dt_avg_sec', (select round(avg(seconds)) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0 and dining_option ilike '%drive%'),
    'ticket_days', (select count(distinct business_date) from toast_tickets where store_code = p_store and business_date between p_from and p_to)
  ) end
$$;
grant execute on function eval_toast_period(text, date, date) to authenticated;

-- scorecards still open: Speed of Service moves to the time measure too
update evaluation_scores s set kind = 'speed', target = a.target, target2 = a.target2, pts_per_unit = a.pts_per_unit, description = a.description, score = null
  from eval_aspects a, evaluations e
 where a.name = 'Speed of Service' and s.aspect_name = a.name and e.id = s.evaluation_id and e.status = 'draft';
