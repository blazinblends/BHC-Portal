-- 12_workspace_users.sql : people are created in the Workspace (Users & Access), which also gives module access.
-- Inside each module only the role is set. Workspace admin is its own permission, separate from module admin.

alter table app_users add column if not exists is_ws_admin boolean not null default false;
update app_users set is_ws_admin = true where email in ('blazinblends@blazinhotchicken.com', 'operations@blazinhotchicken.com');

create or replace function ws_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_ws_admin from app_users where email = me_email() and active), false)
$$;
grant execute on function ws_admin() to authenticated;

-- workspace admins manage people
drop policy if exists ws_users on app_users;
create policy ws_users on app_users for all using (ws_admin()) with check (ws_admin());
drop policy if exists read_self on app_users;
create policy read_self on app_users for select using (email = me_email() or is_admin() or ws_admin() or eval_is_admin());

-- module access: managed by workspace admins; module admins can see who is in their module
drop policy if exists admin_modules on modules;
create policy admin_modules on modules for all using (ws_admin()) with check (ws_admin());
drop policy if exists admin_user_modules on user_modules;
create policy admin_user_modules on user_modules for all using (ws_admin()) with check (ws_admin());
drop policy if exists read_user_modules on user_modules;
create policy read_user_modules on user_modules for select using (email = me_email() or ws_admin() or is_admin() or eval_is_admin());

-- give / take away a module; taking it away also clears the person's role inside that module
create or replace function set_module_access(p_email text, p_module text, p_on boolean)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not ws_admin() then raise exception 'Only a workspace admin can change module access.'; end if;
  if p_on then
    insert into user_modules(email, module_key) values (lower(p_email), p_module) on conflict do nothing;
  else
    delete from user_modules where email = lower(p_email) and module_key = p_module;
    if p_module = 'production' then
      update app_users set is_admin = false, is_production = false, is_driver = false, is_viewer = false where email = lower(p_email);
    elsif p_module = 'evaluations' then
      delete from eval_roles where email = lower(p_email);
    end if;
  end if;
end $$;
grant execute on function set_module_access(text, text, boolean) to authenticated;

-- access is now chosen when the person is created, so no automatic Production access
drop trigger if exists app_users_grant_production on app_users;

-- passwords and account status: workspace admins (and Production admins, as before)
create or replace function admin_set_password(p_email text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
declare n int;
begin
  if not (ws_admin() or is_admin()) then raise exception 'Admin only.'; end if;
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
  if not (ws_admin() or is_admin()) then raise exception 'Admin only.'; end if;
  return query select lower(u.email)::text, u.created_at, u.last_sign_in_at from auth.users u;
end $$;

-- Evaluations: workspace admins are Admin there (instead of Production admins)
create or replace function eval_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when not exists (select 1 from user_modules where email = me_email() and module_key = 'evaluations') then null
    when ws_admin() then 'admin'
    else (select role from eval_roles where email = me_email())
  end
$$;
