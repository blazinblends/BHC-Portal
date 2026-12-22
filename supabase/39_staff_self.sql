-- 39_staff_self.sql : only Evaluations admins review and write up managers (and everybody).
-- Everyone else — store managers and evaluators — sees and writes about the marked jobs only (nothing marked = nobody),
-- and never about themselves (matched by their name in the portal against the Toast employee).

create or replace function staff_jobs_ok(p_jobs text[]) returns boolean
language sql stable security definer set search_path = public as $$
  select case when coalesce(cardinality(p_jobs), 0) = 0
              then coalesce((select evaluate from staff_jobs where job = '(none)'), false)
              else not exists (select 1 from unnest(p_jobs) j where not coalesce((select evaluate from staff_jobs s where s.job = j), false)) end
$$;
create or replace function staff_is_me(p_first text, p_last text, p_chosen text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from app_users a where a.email = me_email() and nullif(trim(a.name), '') is not null
    and lower(regexp_replace(trim(a.name), '\s+', ' ', 'g')) in (
      lower(regexp_replace(trim(coalesce(p_first, '') || ' ' || coalesce(p_last, '')), '\s+', ' ', 'g')),
      lower(regexp_replace(trim(coalesce(p_chosen, '') || ' ' || coalesce(p_last, '')), '\s+', ' ', 'g'))))
$$;
create or replace function staff_evaluable(p_store text, p_guid text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select staff_jobs_ok(jobs) and not staff_is_me(first_name, last_name, chosen_name) from employees where store_code = p_store and guid = p_guid), false)
$$;
grant execute on function staff_is_me(text, text, text) to authenticated;
drop policy if exists r on employees;
create policy r on employees for select using (staff_can_see(store_code) and (eval_is_admin() or (staff_jobs_ok(jobs) and not staff_is_me(first_name, last_name, chosen_name))));
