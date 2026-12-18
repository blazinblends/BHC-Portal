-- 16_eval_period.sql : each scorecard evaluates a period (normally one full month).
alter table evaluations add column if not exists period_start date;
alter table evaluations add column if not exists period_end date;
-- existing scorecards: the month of their visit date
update evaluations set period_start = date_trunc('month', eval_date)::date,
  period_end = (date_trunc('month', eval_date) + interval '1 month - 1 day')::date
 where period_start is null;
alter table evaluations drop constraint if exists evaluations_period_ok;
alter table evaluations add constraint evaluations_period_ok check (period_start is null or period_end is null or period_start <= period_end);
create index if not exists evaluations_period on evaluations(store_code, period_start);

drop function if exists start_evaluation(text, date, text);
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
  insert into evaluation_scores(evaluation_id, aspect_id, aspect_name, description, weight, sort, kind, target, pts_per_unit, period)
  select v_id, id, name, description, weight, sort, kind, target, pts_per_unit,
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
   where evaluation_id = p_id and ((kind = 'metric' and actual is null) or (kind = 'deviations' and not checked and jsonb_array_length(deviations) = 0));
  if v_missing is not null then raise exception 'Still to review: %', v_missing; end if;
  update evaluation_scores set score = eval_line_score(kind, target, pts_per_unit, actual, deviations) where evaluation_id = p_id;
  select sum(score * weight) / 10 into v_pct from evaluation_scores where evaluation_id = p_id;
  update evaluations set status = 'submitted', submitted_at = now(), total_pct = round(v_pct, 1), total = round(v_pct / 10, 2) where id = p_id;
end $$;
