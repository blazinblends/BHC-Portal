-- 13_scorecard_v2.sql : scoring by deviations and by metric vs target; total score in % (out of 100).
-- Food Cost and Labor % are fixed metric aspects (always on the scorecard). The rest lose points per deviation found.

alter table eval_aspects add column if not exists kind text not null default 'deviations';
alter table eval_aspects add column if not exists locked boolean not null default false;
alter table eval_aspects add column if not exists target numeric;              -- metric: target % (e.g. 40)
alter table eval_aspects add column if not exists pts_per_unit numeric not null default 1;  -- per deviation, or per 1% over target
do $$ begin
  alter table eval_aspects add constraint eval_aspects_kind check (kind in ('deviations','metric'));
exception when duplicate_object then null; end $$;

alter table evaluation_scores add column if not exists kind text not null default 'deviations';
alter table evaluation_scores add column if not exists target numeric;
alter table evaluation_scores add column if not exists pts_per_unit numeric not null default 1;
alter table evaluation_scores add column if not exists actual numeric;          -- metric: the real % for the period
alter table evaluation_scores add column if not exists period text;            -- metric: month of the P&L, e.g. 2026-11
alter table evaluation_scores add column if not exists deviations jsonb not null default '[]'::jsonb;  -- [{ "note": "…" }]

alter table evaluations add column if not exists total_pct numeric;            -- total score out of 100%

-- Food Cost and Labor: fixed, measured against a target
update eval_aspects set kind = 'metric', locked = true, target = 40, pts_per_unit = 2, active = true,
  description = 'Food cost as % of sales for the last closed month, vs. the target. At or below target = 10; loses points for every 1% over.'
 where name = 'Food Cost';
update eval_aspects set kind = 'metric', locked = true, target = 20, pts_per_unit = 2, active = true,
  description = 'Labor cost as % of sales for the last closed month, vs. the target. At or below target = 10; loses points for every 1% over.'
 where name = 'Labor %';
-- the rest: start at 10, lose 1 point per deviation found
update eval_aspects a set kind = 'deviations', pts_per_unit = 1, description = v.d
from (values
 ('Cleaning', 'Kitchen, dining room, restrooms, exterior and dumpster area. Each dirty surface, grease build-up, unstocked restroom, overflowing trash or dirty piece of equipment is a deviation.'),
 ('Customer Service', 'Greeting every customer, friendliness, upselling, order delivery time, and Google Reviews (rating and replies to bad reviews).'),
 ('Organization', 'Workstations set up and clean, storage labeled and off the floor, FIFO in walk-in and dry storage, back of house in order.'),
 ('Policies', 'Phone use, uniform and personal presentation (hat or hairnet, clean uniform), break schedule and clock-in rules.'),
 ('Speed of Service', 'Orders out within the time standard (counter, drive-thru, online), no tickets backing up, product cooked ahead per build-to levels.'),
 ('Food Health and Safety', 'Food and cooler/freezer temperatures, date labels, handwashing and gloves, sanitizer buckets, no cross-contamination.'),
 ('Inventory', 'Counts match the system, PAR levels followed, no expired or missing product, orders placed on time.'),
 ('Maintenance', 'Equipment working, preventive maintenance up to date (A/C filters, A/C temperature, fryers, hood), repairs reported.'),
 ('Standards', 'Recipes and portions, food presentation, brand consistency and taste test.')
) v(n, d) where a.name = v.n and not a.locked;

-- fixed aspects can't be removed, turned off or turned into another kind
create or replace function eval_aspects_guard() returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' and old.locked then raise exception '% is fixed on the scorecard and can''t be removed.', old.name; end if;
  if tg_op = 'UPDATE' and old.locked and (not new.active or new.kind <> old.kind or not new.locked) then
    raise exception '% is fixed on the scorecard: you can change its target, points and weight only.', old.name; end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists eval_aspects_guard on eval_aspects;
create trigger eval_aspects_guard before update or delete on eval_aspects for each row execute function eval_aspects_guard();

-- score of one aspect (0–10)
create or replace function eval_line_score(p_kind text, p_target numeric, p_pts numeric, p_actual numeric, p_dev jsonb)
returns numeric language sql immutable as $$
  select case when p_kind = 'metric' then
           case when p_actual is null then null else greatest(0, least(10, 10 - greatest(0, p_actual - p_target) * p_pts)) end
         else greatest(0, 10 - jsonb_array_length(coalesce(p_dev, '[]'::jsonb)) * p_pts) end
$$;

-- start: copy the aspects with their rules into the scorecard
create or replace function start_evaluation(p_store text, p_date date, p_manager text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not eval_can_score() then raise exception 'Only evaluators can start a scorecard.'; end if;
  insert into evaluations(store_code, eval_date, manager_name, evaluator_email, evaluator_name)
  values (p_store, coalesce(p_date, (now() at time zone 'America/Chicago')::date), nullif(trim(p_manager), ''), me_email(),
          (select name from app_users where email = me_email()))
  returning id into v_id;
  insert into evaluation_scores(evaluation_id, aspect_id, aspect_name, description, weight, sort, kind, target, pts_per_unit, score)
  select v_id, id, name, description, weight, sort, kind, target, pts_per_unit, case when kind = 'deviations' then 10 end
  from eval_aspects where active;
  return v_id;
end $$;

-- submit: recompute every score here, total in %
create or replace function submit_evaluation(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare e evaluations; v_missing text; v_pct numeric;
begin
  select * into e from evaluations where id = p_id;
  if not found then raise exception 'Scorecard not found.'; end if;
  if e.status <> 'draft' then raise exception 'This scorecard was already submitted.'; end if;
  if not (eval_is_admin() or (eval_can_score() and e.evaluator_email = me_email())) then raise exception 'Only its evaluator or an admin can submit it.'; end if;
  update evaluation_scores set score = eval_line_score(kind, target, pts_per_unit, actual, deviations) where evaluation_id = p_id;
  select string_agg(aspect_name, ', ') into v_missing from evaluation_scores where evaluation_id = p_id and score is null;
  if v_missing is not null then raise exception 'Type the actual %% for: %', v_missing; end if;
  select sum(score * weight) / 10 into v_pct from evaluation_scores where evaluation_id = p_id;
  update evaluations set status = 'submitted', submitted_at = now(), total_pct = round(v_pct, 1), total = round(v_pct / 10, 2) where id = p_id;
end $$;

create or replace function reopen_evaluation(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not eval_is_admin() then raise exception 'Only an admin can reopen a scorecard.'; end if;
  update evaluations set status = 'draft', submitted_at = null, total = null, total_pct = null where id = p_id;
end $$;

-- scorecards submitted before this change: total in % too
update evaluations set total_pct = round(total * 10, 1) where status = 'submitted' and total_pct is null and total is not null;
