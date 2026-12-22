-- 38_staff_jobs.sql : which Toast jobs are evaluated in Team (admin only).
-- An employee is evaluated only when every job they hold is marked (so a cashier who is also Store Manager is left out).
-- Nothing marked yet = everybody, as before. The admin still sees everybody (with a switch); nobody else sees or writes about the rest.

create table if not exists staff_jobs (
  job       text primary key,              -- Toast job title, or '(none)' for employees with no job
  evaluate  boolean not null default false
);
alter table staff_jobs enable row level security;
drop policy if exists r on staff_jobs;
create policy r on staff_jobs for select using (auth.uid() is not null);
drop policy if exists w on staff_jobs;
create policy w on staff_jobs for all using (eval_is_admin()) with check (eval_is_admin());

create or replace function staff_jobs_ok(p_jobs text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from staff_jobs where evaluate)
      or (case when coalesce(cardinality(p_jobs), 0) = 0
               then coalesce((select evaluate from staff_jobs where job = '(none)'), false)
               else not exists (select 1 from unnest(p_jobs) j where not coalesce((select evaluate from staff_jobs s where s.job = j), false)) end)
$$;
create or replace function staff_evaluable(p_store text, p_guid text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select staff_jobs_ok(jobs) from employees where store_code = p_store and guid = p_guid), false)
$$;
grant execute on function staff_jobs_ok(text[]), staff_evaluable(text, text) to authenticated;

drop policy if exists r on employees;
create policy r on employees for select using (staff_can_see(store_code) and (eval_is_admin() or staff_jobs_ok(jobs)));
drop policy if exists r on employee_attendance;
create policy r on employee_attendance for select using (staff_can_see(store_code) and (eval_is_admin() or staff_evaluable(store_code, employee_guid)));
drop policy if exists r on employee_reviews;
create policy r on employee_reviews for select using (staff_can_see(store_code) and (eval_is_admin() or staff_evaluable(store_code, employee_guid)));
drop policy if exists i on employee_reviews;
create policy i on employee_reviews for insert with check (staff_can_write(store_code) and by_email = me_email() and (eval_is_admin() or staff_evaluable(store_code, employee_guid)));
drop policy if exists r on employee_writeups;
create policy r on employee_writeups for select using (staff_can_see(store_code) and (eval_is_admin() or staff_evaluable(store_code, employee_guid)));
drop policy if exists i on employee_writeups;
create policy i on employee_writeups for insert with check (staff_can_write(store_code) and by_email = me_email() and length(trim(description)) > 0
  and (eval_is_admin() or staff_evaluable(store_code, employee_guid)));
