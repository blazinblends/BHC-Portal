-- 41_speed_pct.sql : Speed of Service is scored on the share of orders ready within a goal time,
-- for all orders and for drive-thru separately (e.g. 80% of orders within 8:00). Averages stay as information.
alter table eval_aspects add column if not exists target_pct numeric;        -- % of all orders within target (seconds)
alter table eval_aspects add column if not exists target_pct2 numeric;       -- % of drive-thru orders within target2
alter table evaluation_scores add column if not exists target_pct numeric;
alter table evaluation_scores add column if not exists target_pct2 numeric;
alter table evaluation_scores add column if not exists actual_pct numeric;   -- % of all orders that were within target
alter table evaluation_scores add column if not exists actual_pct2 numeric;  -- % of drive-thru orders within target2

update eval_aspects set target_pct = coalesce(target_pct, 80), target_pct2 = coalesce(target_pct2, 80), pts_per_unit = 0.5,
  description = 'From Toast for the period (order sent to the kitchen → marked ready on the kitchen screen): the share of all orders and of drive-thru orders ready within their goal time. At or above the goal % = 10; loses points for every 1% under. The two are averaged.'
 where name = 'Speed of Service';

create or replace function eval_speed_score(p_pts numeric, p_pct numeric, p_goal numeric, p_pct2 numeric, p_goal2 numeric)
returns numeric language sql immutable as $$
  select case when p_pct is null then null
    when p_pct2 is null then greatest(0, least(10, 10 - greatest(0, p_goal - p_pct) * p_pts))
    else (greatest(0, least(10, 10 - greatest(0, p_goal - p_pct) * p_pts)) + greatest(0, least(10, 10 - greatest(0, p_goal2 - p_pct2) * p_pts))) / 2 end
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
  insert into evaluation_scores(evaluation_id, aspect_id, aspect_name, description, weight, sort, kind, target, target2, target_pct, target_pct2, pts_per_unit, period)
  select v_id, id, name, description, weight, sort, kind, target, target2, target_pct, target_pct2, pts_per_unit,
         case when kind = 'metric' then to_char(p_from, 'YYYY-MM') end
    from eval_aspects where active;
  return v_id;
end $$;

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
   where evaluation_id = p_id and ((kind = 'metric' and actual is null) or (kind = 'speed' and actual_pct is null) or (kind = 'deviations' and not checked and jsonb_array_length(deviations) = 0));
  if v_missing is not null then raise exception 'Still to review: %', v_missing; end if;
  update evaluation_scores set score = case when kind = 'speed' then eval_speed_score(pts_per_unit, actual_pct, target_pct, actual_pct2, target_pct2)
                                            else eval_line_score2(kind, target, pts_per_unit, actual, deviations, target2, actual2) end
   where evaluation_id = p_id;
  select sum(score * weight) / 10 into v_pct from evaluation_scores where evaluation_id = p_id;
  update evaluations set status = 'submitted', submitted_at = now(), total_pct = round(v_pct, 1), total = round(v_pct / 10, 2) where id = p_id;
  perform eval_log(p_id, case when exists (select 1 from evaluation_log where evaluation_id = p_id and action = 'reopened') then 'resubmitted' else 'submitted' end,
                   round(v_pct, 1), null);
end $$;

-- the period's numbers from Toast, with the share of orders within the goal times
create or replace function eval_toast_period2(p_store text, p_from date, p_to date, p_goal int, p_goal2 int)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not (eval_can_score() or eval_is_admin()) then null else
    eval_toast_period(p_store, p_from, p_to) || jsonb_build_object(
      'pct_within', (select round(100.0 * count(*) filter (where seconds <= p_goal) / nullif(count(*), 0), 1) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0),
      'dt_pct_within', (select round(100.0 * count(*) filter (where seconds <= p_goal2) / nullif(count(*), 0), 1) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0 and dining_option ilike '%drive%'))
  end
$$;
grant execute on function eval_toast_period2(text, date, date, int, int) to authenticated;

-- scorecards still open take the new goals; their numbers are filled in again from Toast when opened
update evaluation_scores s set target_pct = a.target_pct, target_pct2 = a.target_pct2, pts_per_unit = a.pts_per_unit, description = a.description, score = null, source = null
  from eval_aspects a, evaluations e
 where a.name = 'Speed of Service' and s.aspect_name = a.name and e.id = s.evaluation_id and e.status = 'draft';
