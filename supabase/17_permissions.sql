-- 17_permissions.sql : one Permissions panel in the Workspace.
-- * Master account (blazinblends@) = full access to every module, no roles needed. Only the master changes permissions.
-- * Each person gets modules + ONE role per module, set from the Workspace card (no role editing inside modules).
--     Production & Logistics: admin · chief · driver · store · viewer
--     Evaluations:            admin · evaluator · store · viewer
--   "store" = Store Manager: uses app_users.store_code (the same store in every module).
-- * Scorecards keep a change log: submitted / reopened (with the previous version) / resubmitted / deleted — who and when.

-- ── master account ──────────────────────────────────────────────
-- is_ws_admin now means "master account". Only blazinblends@ keeps it.
update app_users set is_ws_admin = (email = 'blazinblends@blazinhotchicken.com');

-- Operations was Admin in Evaluations through the workspace-admin flag: keep that as a normal module role
insert into user_modules(email, module_key) select email, 'evaluations' from app_users where email = 'operations@blazinhotchicken.com' on conflict do nothing;
insert into eval_roles(email, role) select 'operations@blazinhotchicken.com', 'admin'
 where exists (select 1 from app_users where email = 'operations@blazinhotchicken.com')
on conflict (email) do update set role = 'admin';

create or replace function is_master() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_ws_admin from app_users where email = me_email() and active), false)
$$;
grant execute on function is_master() to authenticated;
-- ws_admin() is used by older policies: it now means the master account
create or replace function ws_admin() returns boolean
language sql stable security definer set search_path = public as $$ select is_master() $$;

-- the master is Admin everywhere in Production & Logistics
create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin or is_ws_admin from app_users where email = me_email() and active), false)
$$;
create or replace function is_production() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_production or is_admin or is_ws_admin from app_users where email = me_email() and active), false)
$$;
create or replace function is_driver() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_driver or is_admin or is_ws_admin from app_users where email = me_email() and active), false)
$$;
create or replace function can_view_all() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_production or is_admin or is_viewer or is_ws_admin from app_users where email = me_email() and active), false)
$$;

-- …and Admin in Evaluations, with or without a module row
create or replace function eval_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when is_master() then 'admin'
    when not exists (select 1 from user_modules where email = me_email() and module_key = 'evaluations') then null
    else (select role from eval_roles where email = me_email())
  end
$$;

-- ── only the master changes people and permissions ─────────────
-- Production admins used to be able to edit app_users (and their own roles): now read-only for them.
drop policy if exists admin_users on app_users;
drop policy if exists ws_users on app_users;
create policy ws_users on app_users for all using (is_master()) with check (is_master());
drop policy if exists w on eval_roles;
create policy w on eval_roles for all using (is_master()) with check (is_master());

-- save a person in one step: details, modules and the role in each module
create or replace function save_person(p_email text, p_name text, p_store text, p_active boolean, p_prod text, p_eval text)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(p_email)); v_store text := nullif(trim(coalesce(p_store, '')), '');
begin
  if not is_master() then raise exception 'Only the master account can change permissions.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Type a valid e-mail.'; end if;
  if exists (select 1 from app_users where email = v_email and is_ws_admin) then raise exception 'The master account always has full access.'; end if;
  if p_prod is not null and p_prod not in ('admin','chief','driver','store','viewer') then raise exception 'Unknown Production & Logistics role.'; end if;
  if p_eval is not null and p_eval not in ('admin','evaluator','store','viewer') then raise exception 'Unknown Evaluations role.'; end if;
  if 'store' in (coalesce(p_prod, ''), coalesce(p_eval, '')) then
    if v_store is null then raise exception 'Choose the store this manager runs.'; end if;
  else v_store := null; end if;

  insert into app_users(email, name, store_code, active) values (v_email, nullif(trim(p_name), ''), v_store, coalesce(p_active, true))
  on conflict (email) do update set name = excluded.name, store_code = excluded.store_code, active = excluded.active;

  -- Production & Logistics
  update app_users set is_admin = coalesce(p_prod = 'admin', false), is_production = coalesce(p_prod = 'chief', false),
         is_driver = coalesce(p_prod = 'driver', false), is_viewer = coalesce(p_prod = 'viewer', false) where email = v_email;
  if p_prod is null then delete from user_modules where email = v_email and module_key = 'production';
  else insert into user_modules(email, module_key) values (v_email, 'production') on conflict do nothing; end if;

  -- Evaluations
  if p_eval is null then
    delete from user_modules where email = v_email and module_key = 'evaluations';
    delete from eval_roles where email = v_email;
  else
    insert into user_modules(email, module_key) values (v_email, 'evaluations') on conflict do nothing;
    if p_eval = 'store' then delete from eval_roles where email = v_email;
    else insert into eval_roles(email, role) values (v_email, p_eval) on conflict (email) do update set role = excluded.role; end if;
  end if;
end $$;
grant execute on function save_person(text, text, text, boolean, text, text) to authenticated;

-- passwords: master only
create or replace function admin_set_password(p_email text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
declare n int;
begin
  if not is_master() then raise exception 'Only the master account can reset passwords.'; end if;
  if length(coalesce(p_password,'')) < 8 then raise exception 'Use at least 8 characters.'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')), updated_at = now()
   where lower(email) = lower(trim(p_email));
  get diagnostics n = row_count;
  if n = 0 then raise exception 'This person has not created an account yet. Ask them to use "First time here? Create your password".'; end if;
end $$;
create or replace function admin_accounts()
returns table(email text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_master() then raise exception 'Master account only.'; end if;
  return query select lower(u.email)::text, u.created_at, u.last_sign_in_at from auth.users u;
end $$;

-- ── scorecard change log ───────────────────────────────────────
create table if not exists evaluation_log (
  id             bigserial primary key,
  evaluation_id  bigint not null,          -- no foreign key: the log stays after a scorecard is deleted
  store_code     text,
  action         text not null check (action in ('submitted','reopened','resubmitted','deleted')),
  by_email       text not null default me_email(),
  by_name        text,
  at             timestamptz not null default now(),
  total_pct      numeric,                  -- score at that moment (for 'reopened'/'deleted': the score it had)
  snapshot       jsonb                     -- the full version before a reopen / delete: scorecard + aspects
);
create index if not exists evaluation_log_eval on evaluation_log(evaluation_id, at);
alter table evaluation_log enable row level security;
drop policy if exists r on evaluation_log;
create policy r on evaluation_log for select using (eval_can_read_all() or (store_code = eval_my_store() and action <> 'deleted'));
-- written only by the functions below (no insert/update/delete policy = nobody edits the log)

create or replace function eval_snapshot(p_id bigint) returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object('scorecard', to_jsonb(e),
         'aspects', coalesce((select jsonb_agg(to_jsonb(s) order by s.sort) from evaluation_scores s where s.evaluation_id = e.id), '[]'::jsonb))
  from evaluations e where e.id = p_id
$$;

create or replace function eval_log(p_id bigint, p_action text, p_pct numeric, p_snap jsonb)
returns void language sql security definer set search_path = public as $$
  insert into evaluation_log(evaluation_id, store_code, action, by_email, by_name, total_pct, snapshot)
  select p_id, (select store_code from evaluations where id = p_id), p_action, me_email(),
         (select name from app_users where email = me_email()), p_pct, p_snap
$$;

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
  perform eval_log(p_id, case when exists (select 1 from evaluation_log where evaluation_id = p_id and action = 'reopened') then 'resubmitted' else 'submitted' end,
                   round(v_pct, 1), null);
end $$;

-- reopen keeps the version it had, so it can be compared later
create or replace function reopen_evaluation(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
declare e evaluations;
begin
  if not eval_is_admin() then raise exception 'Only an admin can reopen a scorecard.'; end if;
  select * into e from evaluations where id = p_id for update;
  if not found then raise exception 'Scorecard not found.'; end if;
  if e.status <> 'submitted' then raise exception 'Only a submitted scorecard can be reopened.'; end if;
  perform eval_log(p_id, 'reopened', e.total_pct, eval_snapshot(p_id));
  update evaluations set status = 'draft', submitted_at = null, total = null, total_pct = null where id = p_id;
end $$;

-- deleting a scorecard that was ever submitted keeps a copy in the log
create or replace function evaluations_log_delete() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'submitted' or exists (select 1 from evaluation_log where evaluation_id = old.id) then
    perform eval_log(old.id, 'deleted', old.total_pct, eval_snapshot(old.id));
  end if;
  return old;
end $$;
drop trigger if exists evaluations_log_delete on evaluations;
create trigger evaluations_log_delete before delete on evaluations for each row execute function evaluations_log_delete();

grant execute on function eval_snapshot(bigint), submit_evaluation(bigint), reopen_evaluation(bigint) to authenticated;
revoke execute on function eval_log(bigint, text, numeric, jsonb) from public, authenticated;

-- scorecards already submitted: one "submitted" line so their history starts somewhere
insert into evaluation_log(evaluation_id, store_code, action, by_email, by_name, at, total_pct)
select e.id, e.store_code, 'submitted', e.evaluator_email, e.evaluator_name, coalesce(e.submitted_at, e.created_at), e.total_pct
from evaluations e
where e.status = 'submitted' and not exists (select 1 from evaluation_log l where l.evaluation_id = e.id);
