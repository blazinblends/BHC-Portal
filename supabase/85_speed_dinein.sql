-- 85: Speed of Service gets a third part, dine-in (its own goal time and %), and a weight for each part
-- (all orders · drive-thru · dine-in, in % adding up to 100). The score is the weighted average of the parts that have data.
alter table eval_aspects add column if not exists target3 numeric, add column if not exists target_pct3 numeric,
  add column if not exists w1 numeric, add column if not exists w2 numeric, add column if not exists w3 numeric;
alter table evaluation_scores add column if not exists target3 numeric, add column if not exists target_pct3 numeric,
  add column if not exists actual3 numeric, add column if not exists actual_pct3 numeric,
  add column if not exists w1 numeric, add column if not exists w2 numeric, add column if not exists w3 numeric;

update eval_aspects set target3 = coalesce(target3, 480), target_pct3 = coalesce(target_pct3, target_pct), w1 = coalesce(w1, 34), w2 = coalesce(w2, 33), w3 = coalesce(w3, 33),
  description = 'From Toast for the period (order sent to the kitchen → marked ready on the kitchen screen): the share of all orders, of drive-thru orders and of dine-in orders ready within their goal time. At or above the goal % = 10; loses points for every 1% under. The three are averaged with their weights.'
 where kind = 'speed';

create or replace function eval_speed_score3(p_pts numeric, p1 numeric, g1 numeric, p2 numeric, g2 numeric, p3 numeric, g3 numeric, w1 numeric, w2 numeric, w3 numeric)
returns numeric language sql immutable as $$
  with parts(p, g, w) as (values (p1, g1, coalesce(w1, 1)), (p2, g2, coalesce(w2, 1)), (p3, g3, coalesce(w3, 1)))
  select case when p1 is null then null else
    sum(greatest(0, least(10, 10 - greatest(0, g - p) * p_pts)) * w) / nullif(sum(w), 0) end
  from parts where p is not null and g is not null and w > 0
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
  insert into evaluation_scores(evaluation_id, aspect_id, aspect_name, description, weight, sort, kind, target, target2, target_pct, target_pct2, pts_per_unit, period,
                                target3, target_pct3, w1, w2, w3)
  select v_id, id, name, description, weight, sort, kind, target, target2, target_pct, target_pct2, pts_per_unit,
         case when kind = 'metric' then to_char(p_from, 'YYYY-MM') end, target3, target_pct3, w1, w2, w3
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
  update evaluation_scores set score = case when kind = 'speed' then eval_speed_score3(pts_per_unit, actual_pct, target_pct, actual_pct2, target_pct2, actual_pct3, target_pct3, w1, w2, w3)
                                            else eval_line_score2(kind, target, pts_per_unit, actual, deviations, target2, actual2) end
   where evaluation_id = p_id;
  select sum(score * weight) / 10 into v_pct from evaluation_scores where evaluation_id = p_id;
  update evaluations set status = 'submitted', submitted_at = now(), total_pct = round(v_pct, 1), total = round(v_pct / 10, 2) where id = p_id;
  perform eval_log(p_id, case when exists (select 1 from evaluation_log where evaluation_id = p_id and action = 'reopened') then 'resubmitted' else 'submitted' end,
                   round(v_pct, 1), null);
end $$;

-- the period's numbers from Toast, with the share of orders within each goal time (dine-in too)
create or replace function eval_toast_period3(p_store text, p_from date, p_to date, p_goal int, p_goal2 int, p_goal3 int)
returns jsonb language sql stable security definer set search_path = public as $$
  select case when not (eval_can_score() or eval_is_admin()) then null else
    eval_toast_period2(p_store, p_from, p_to, p_goal, p_goal2) || jsonb_build_object(
      'di_pct_within', (select round(100.0 * count(*) filter (where seconds <= p_goal3) / nullif(count(*), 0), 1) from toast_tickets where store_code = p_store and business_date between p_from and p_to and seconds > 0 and dining_option ilike '%dine%'))
  end
$$;
grant execute on function eval_toast_period3(text, date, date, int, int, int) to authenticated;

-- scorecards still open take the dine-in goal and the weights; their numbers are filled in again from Toast when opened
update evaluation_scores s set target3 = a.target3, target_pct3 = a.target_pct3, w1 = a.w1, w2 = a.w2, w3 = a.w3, description = a.description
  from eval_aspects a, evaluations e
 where a.kind = 'speed' and s.aspect_name = a.name and e.id = s.evaluation_id and e.status = 'draft';
