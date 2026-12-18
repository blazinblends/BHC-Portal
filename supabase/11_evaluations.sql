-- 11_evaluations.sql : Evaluations module — store scorecards from general-management visits.
-- Roles inside the module: admin (setup + everything), evaluator (scores stores), viewer (owners: read all).
-- Store accounts (app_users.store_code) with module access see their own store's submitted scorecards.

insert into modules(key, name, description, icon, sort)
values ('evaluations', 'Evaluations', 'Store scorecards: visits, scores, history and trends', 'clipboard', 2)
on conflict (key) do nothing;

create table if not exists eval_roles (
  email  text primary key references app_users(email) on update cascade on delete cascade,
  role   text not null check (role in ('admin','evaluator','viewer'))
);

create or replace function eval_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from user_modules where email = me_email() and module_key = 'evaluations') then null
    when is_admin() then 'admin'
    else (select role from eval_roles where email = me_email())
  end
$$;
create or replace function eval_is_admin() returns boolean language sql stable as $$ select eval_role() = 'admin' $$;
create or replace function eval_can_score() returns boolean language sql stable as $$ select eval_role() in ('admin','evaluator') $$;
create or replace function eval_can_read_all() returns boolean language sql stable as $$ select eval_role() is not null $$;
create or replace function eval_my_store() returns text
language sql stable security definer set search_path = public as $$
  select a.store_code from app_users a
  where a.email = me_email() and a.active
    and exists (select 1 from user_modules m where m.email = a.email and m.module_key = 'evaluations')
$$;

-- the aspects of the scorecard (Blazin Hot Chicken Restaurant Scorecard – Master Copy)
create table if not exists eval_aspects (
  id           serial primary key,
  name         text not null,
  description  text,
  weight       numeric not null check (weight >= 0 and weight <= 100),   -- percent
  sort         int not null default 0,
  active       boolean not null default true
);

create table if not exists evaluations (
  id              bigserial primary key,
  store_code      text not null references stores(code) on update cascade,
  eval_date       date not null default (now() at time zone 'America/Chicago')::date,
  manager_name    text,                       -- store manager in charge that day (history follows the person)
  evaluator_email text not null default me_email(),
  evaluator_name  text,
  status          text not null default 'draft' check (status in ('draft','submitted')),
  total           numeric,                    -- weighted score out of 10, set on submit
  summary         text,
  created_at      timestamptz not null default now(),
  submitted_at    timestamptz,
  ack_at          timestamptz,                -- store manager marked it as read
  ack_by          text,
  manager_comment text
);
create index if not exists evaluations_store on evaluations(store_code, eval_date desc);

-- one row per aspect; name, description and weight are copied so later weight changes don't rewrite history
create table if not exists evaluation_scores (
  evaluation_id  bigint not null references evaluations(id) on delete cascade,
  aspect_id      int references eval_aspects(id) on delete set null,
  aspect_name    text not null,
  description    text,
  weight         numeric not null,
  sort           int not null default 0,
  score          numeric check (score >= 0 and score <= 10),
  comment        text,
  primary key (evaluation_id, aspect_name)
);

alter table eval_roles enable row level security;
alter table eval_aspects enable row level security;
alter table evaluations enable row level security;
alter table evaluation_scores enable row level security;

drop policy if exists r on eval_roles;  create policy r on eval_roles for select using (eval_can_read_all() or email = me_email());
drop policy if exists w on eval_roles;  create policy w on eval_roles for all using (eval_is_admin()) with check (eval_is_admin());
drop policy if exists r on eval_aspects; create policy r on eval_aspects for select using (eval_can_read_all() or eval_my_store() is not null);
drop policy if exists w on eval_aspects; create policy w on eval_aspects for all using (eval_is_admin()) with check (eval_is_admin());

drop policy if exists r on evaluations;
create policy r on evaluations for select using (
  (eval_can_read_all() and (status = 'submitted' or eval_can_score()))
  or (status = 'submitted' and store_code = eval_my_store()));
drop policy if exists ins on evaluations;
create policy ins on evaluations for insert with check (eval_can_score() and status = 'draft' and evaluator_email = me_email());
drop policy if exists upd on evaluations;
create policy upd on evaluations for update using (status = 'draft' and (evaluator_email = me_email() or eval_is_admin()))
  with check (status = 'draft');
drop policy if exists del on evaluations;
create policy del on evaluations for delete using ((status = 'draft' and evaluator_email = me_email()) or eval_is_admin());

drop policy if exists r on evaluation_scores;
create policy r on evaluation_scores for select using (exists (select 1 from evaluations e where e.id = evaluation_id));
drop policy if exists w on evaluation_scores;
create policy w on evaluation_scores for all
  using (exists (select 1 from evaluations e where e.id = evaluation_id and e.status = 'draft' and (e.evaluator_email = me_email() or eval_is_admin())))
  with check (exists (select 1 from evaluations e where e.id = evaluation_id and e.status = 'draft' and (e.evaluator_email = me_email() or eval_is_admin())));

-- start a scorecard: copies the current aspects and weights into it
create or replace function start_evaluation(p_store text, p_date date, p_manager text)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not eval_can_score() then raise exception 'Only evaluators can start a scorecard.'; end if;
  insert into evaluations(store_code, eval_date, manager_name, evaluator_email, evaluator_name)
  values (p_store, coalesce(p_date, (now() at time zone 'America/Chicago')::date), nullif(trim(p_manager), ''), me_email(),
          (select name from app_users where email = me_email()))
  returning id into v_id;
  insert into evaluation_scores(evaluation_id, aspect_id, aspect_name, description, weight, sort)
  select v_id, id, name, description, weight, sort from eval_aspects where active;
  return v_id;
end $$;

-- submit: every aspect scored; total = Σ score × weight / 100 (out of 10)
create or replace function submit_evaluation(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare e evaluations; v_missing int; v_total numeric;
begin
  select * into e from evaluations where id = p_id;
  if not found then raise exception 'Scorecard not found.'; end if;
  if e.status <> 'draft' then raise exception 'This scorecard was already submitted.'; end if;
  if not (eval_is_admin() or (eval_can_score() and e.evaluator_email = me_email())) then raise exception 'Only its evaluator or an admin can submit it.'; end if;
  select count(*) filter (where score is null), sum(score * weight) / 100 into v_missing, v_total from evaluation_scores where evaluation_id = p_id;
  if v_missing > 0 then raise exception 'Score every aspect before submitting (% missing).', v_missing; end if;
  update evaluations set status = 'submitted', submitted_at = now(), total = round(v_total, 2) where id = p_id;
end $$;

-- admin: reopen a submitted scorecard to fix it
create or replace function reopen_evaluation(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not eval_is_admin() then raise exception 'Only an admin can reopen a scorecard.'; end if;
  update evaluations set status = 'draft', submitted_at = null, total = null where id = p_id;
end $$;

-- store manager: mark as read and leave a comment (scores can't be changed)
create or replace function acknowledge_evaluation(p_id bigint, p_comment text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from evaluations where id = p_id and status = 'submitted' and store_code = eval_my_store()) then
    raise exception 'Only the store''s own account can mark this scorecard as read.'; end if;
  update evaluations set ack_at = now(), ack_by = (select coalesce(name, email) from app_users where email = me_email()),
         manager_comment = nullif(trim(p_comment), '') where id = p_id;
end $$;

grant execute on function eval_role(), eval_is_admin(), eval_can_score(), eval_can_read_all(), eval_my_store(),
  start_evaluation(text, date, text), submit_evaluation(bigint), reopen_evaluation(bigint), acknowledge_evaluation(bigint, text) to authenticated;

-- the aspects and weights from the Master Copy (weights in %; they add up to 100)
insert into eval_aspects(name, description, weight, sort)
select * from (values
 ('Food Cost', 'Food cost % vs. period target', 15, 1),
 ('Labor %', 'Labor cost % of sales, within target', 15, 2),
 ('Cleaning', 'Overall cleanliness: kitchen, dining room, restrooms, exterior', 10, 3),
 ('Customer Service', 'Friendliness and treatment of customers by staff (upselling, reviews)', 8, 4),
 ('Organization', 'Order of the site: work stations, storage, back of house', 7, 5),
 ('Policies', 'Compliance with phone-use, uniform/personal presentation, and break-schedule policies', 8, 6),
 ('Speed of Service', 'Order attention and fulfillment time within standard', 10, 7),
 ('Food Health and Safety', 'Safe food handling, temperatures, dating, and sanitary compliance', 15, 8),
 ('Inventory', 'Inventory control and accuracy, par level compliance', 5, 9),
 ('Maintenance', 'Condition of equipment and facilities, preventive maintenance up to date (A/C Filters, A/C Temp)', 5, 10),
 ('Standards', 'Compliance with company standards and procedures (recipes, presentation, brand consistency, taste test)', 2, 11)
) v(name, description, weight, sort)
where not exists (select 1 from eval_aspects);

-- who sees the module: portal admins (as module admins) and every store account (their own results)
insert into user_modules(email, module_key)
select email, 'evaluations' from app_users where active and (is_admin or store_code is not null)
on conflict do nothing;
