-- 14_scorecard_checked.sql : every deviation aspect must be reviewed: either deviations are added or "No deviations" is marked.

alter table evaluation_scores add column if not exists checked boolean not null default false;
update evaluation_scores s set checked = true from evaluations e where e.id = s.evaluation_id and e.status = 'submitted';
update evaluation_scores set checked = true where jsonb_array_length(deviations) > 0;
-- drafts: aspects not reviewed yet have no score
update evaluation_scores s set score = null from evaluations e
 where e.id = s.evaluation_id and e.status = 'draft' and s.kind = 'deviations' and not s.checked;

create or replace function start_evaluation(p_store text, p_date date, p_manager text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not eval_can_score() then raise exception 'Only evaluators can start a scorecard.'; end if;
  insert into evaluations(store_code, eval_date, manager_name, evaluator_email, evaluator_name)
  values (p_store, coalesce(p_date, (now() at time zone 'America/Chicago')::date), nullif(trim(p_manager), ''), me_email(),
          (select name from app_users where email = me_email()))
  returning id into v_id;
  insert into evaluation_scores(evaluation_id, aspect_id, aspect_name, description, weight, sort, kind, target, pts_per_unit)
  select v_id, id, name, description, weight, sort, kind, target, pts_per_unit from eval_aspects where active;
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
  select string_agg(aspect_name, ', ' order by sort) into v_missing from evaluation_scores
   where evaluation_id = p_id and ((kind = 'metric' and actual is null) or (kind = 'deviations' and not checked and jsonb_array_length(deviations) = 0));
  if v_missing is not null then raise exception 'Still to review: %', v_missing; end if;
  update evaluation_scores set score = eval_line_score(kind, target, pts_per_unit, actual, deviations) where evaluation_id = p_id;
  select sum(score * weight) / 10 into v_pct from evaluation_scores where evaluation_id = p_id;
  update evaluations set status = 'submitted', submitted_at = now(), total_pct = round(v_pct, 1), total = round(v_pct / 10, 2) where id = p_id;
end $$;
