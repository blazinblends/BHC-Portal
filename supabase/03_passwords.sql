-- 03_passwords.sql : admin can reset a user's password and see who has created an account
create or replace function admin_set_password(p_email text, p_password text)
returns void language plpgsql security definer set search_path = public, extensions, auth as $$
declare n int;
begin
  if not is_admin() then raise exception 'Admin only.'; end if;
  if length(coalesce(p_password,'')) < 8 then raise exception 'Use at least 8 characters.'; end if;
  update auth.users
     set encrypted_password = extensions.crypt(p_password, extensions.gen_salt('bf')),
         updated_at = now()
   where lower(email) = lower(trim(p_email));
  get diagnostics n = row_count;
  if n = 0 then
    raise exception 'This person has not created an account yet. Ask them to use "First time here? Create your password".';
  end if;
end $$;

create or replace function admin_accounts()
returns table(email text, created_at timestamptz, last_sign_in_at timestamptz)
language plpgsql stable security definer set search_path = public, auth as $$
begin
  if not is_admin() then raise exception 'Admin only.'; end if;
  return query select lower(u.email)::text, u.created_at, u.last_sign_in_at from auth.users u;
end $$;

revoke execute on function admin_set_password(text,text), admin_accounts() from public, anon;
grant execute on function admin_set_password(text,text), admin_accounts() to authenticated;
