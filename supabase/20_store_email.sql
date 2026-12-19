-- 20_store_email.sql : the store's e-mail and its manager's name live on the store (Workspace → Stores).
-- * A store e-mail belongs to the store, not to the person. Giving it the role Store Manager takes the store and the name from the store card.
-- * Changing the manager = changing the name on the store card; the account, role and access stay the same.
-- * Every change of manager is kept with its dates.
-- Run before publishing the page that uses it. Safe to re-run.

alter table stores add column if not exists email text;
create unique index if not exists stores_email_key on stores (lower(email));

-- stores that already have exactly one account: that account's e-mail is the store's e-mail
update stores s set email = u.email
  from (select store_code, min(email) as email from app_users where store_code is not null group by store_code having count(*) = 1) u
 where u.store_code = s.code and s.email is null;

-- ── who has managed each store ─────────────────────────────────
create table if not exists store_managers (
  id          bigserial primary key,
  store_code  text not null references stores(code) on update cascade on delete cascade,
  name        text not null,
  from_date   date not null default (now() at time zone 'America/Chicago')::date,
  to_date     date                      -- null = current manager
);
create index if not exists store_managers_store on store_managers(store_code, id);
alter table store_managers enable row level security;
drop policy if exists r on store_managers;
create policy r on store_managers for select using (is_master());
-- written only by the trigger below (no insert/update/delete policy)

create or replace function stores_clean() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.email := nullif(lower(trim(new.email)), '');
  new.manager_name := nullif(trim(new.manager_name), '');
  if new.email is not null and new.email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Type a valid store e-mail.'; end if;
  if tg_op = 'UPDATE' and old.email is not null and new.email is distinct from old.email
     and exists (select 1 from app_users where email = old.email and store_code = old.code) then
    raise exception 'The account % is Store Manager of this store. Remove that role in Users & Permissions before changing the store e-mail.', old.email;
  end if;
  return new;
end $$;
drop trigger if exists stores_clean on stores;
create trigger stores_clean before insert or update on stores for each row execute function stores_clean();

create or replace function stores_manager_changed() returns trigger
language plpgsql security definer set search_path = public as $$
declare today date := (now() at time zone 'America/Chicago')::date;
begin
  if tg_op = 'INSERT' or new.manager_name is distinct from old.manager_name then
    -- corrected the same day it was typed: not a change of manager
    delete from store_managers where store_code = new.code and to_date is null and from_date = today;
    update store_managers set to_date = today where store_code = new.code and to_date is null;
    if new.manager_name is not null then insert into store_managers(store_code, name, from_date) values (new.code, new.manager_name, today); end if;
  end if;
  -- the store's account always shows the current manager (the store's name while there is none)
  update app_users set name = coalesce(new.manager_name, new.name)
   where email = new.email and store_code = new.code and name is distinct from coalesce(new.manager_name, new.name);
  return null;
end $$;
drop trigger if exists stores_manager_changed on stores;
create trigger stores_manager_changed after insert or update on stores for each row execute function stores_manager_changed();

-- ── save a person: a Store Manager's store and name come from the store that owns the e-mail ──
create or replace function save_person(p_email text, p_name text, p_store text, p_active boolean, p_prod text, p_eval text)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(p_email)); v_name text := nullif(trim(p_name), ''); v_store text;
begin
  if not is_master() then raise exception 'Only the master account can change permissions.'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Type a valid e-mail.'; end if;
  if exists (select 1 from app_users where email = v_email and is_ws_admin) then raise exception 'The master account always has full access.'; end if;
  if p_prod is not null and p_prod not in ('admin','chief','driver','store','viewer') then raise exception 'Unknown Production & Logistics role.'; end if;
  if p_eval is not null and p_eval not in ('admin','evaluator','store','viewer') then raise exception 'Unknown Evaluations role.'; end if;
  if 'store' in (coalesce(p_prod, ''), coalesce(p_eval, '')) then
    -- p_store is no longer used: the e-mail decides the store
    select code, coalesce(manager_name, name) into v_store, v_name from stores where email = v_email;
    if v_store is null then raise exception 'This e-mail doesn''t belong to any store. Add it to the store''s card in Stores first.'; end if;
  end if;

  insert into app_users(email, name, store_code, active) values (v_email, v_name, v_store, coalesce(p_active, true))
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
