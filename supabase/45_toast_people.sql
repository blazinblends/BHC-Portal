-- People and stores linked to Toast.
-- employees.email: the e-mail each employee has in Toast (brought by the nightly staff sync).
-- app_users.toast_employee: the Toast employee a portal user is (matched by e-mail or picked by hand).
-- stores.manager_employee: the Toast employee who manages the store (its manager_name follows that person).

alter table employees add column if not exists email text;
create index if not exists employees_email on employees (lower(email));
alter table app_users add column if not exists toast_employee text;
alter table stores add column if not exists manager_employee text;

-- master only: link (or unlink, p_guid null) a portal user to a Toast employee
create or replace function set_user_toast(p_email text, p_guid text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_master() then raise exception 'Only the master account can change this.'; end if;
  update app_users set toast_employee = nullif(trim(p_guid), '') where email = lower(trim(p_email));
end $$;
grant execute on function set_user_toast(text, text) to authenticated;
