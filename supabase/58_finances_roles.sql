-- 58_finances_roles.sql : Finances opens to people other than the master account.
--   master : everything, and the only one who changes Settings (report settings, category rules), Goals and permissions
--   admin  : sees everything and adds, edits and deletes expenses and purchases
--   viewer : sees everything, changes nothing
create table if not exists fin_roles (
  email text primary key references app_users(email) on update cascade on delete cascade,
  role  text not null check (role in ('admin','viewer'))
);
alter table fin_roles enable row level security;
drop policy if exists read_fin_roles on fin_roles;
create policy read_fin_roles on fin_roles for select using (email = me_email() or is_master());

create or replace function fin_role() returns text
language sql stable security definer set search_path = public as $$
  select case
    when is_master() then 'master'
    when not exists (select 1 from user_modules m join app_users a on a.email = m.email and a.active
                     where m.email = me_email() and m.module_key = 'finances') then null
    else (select role from fin_roles where email = me_email())
  end
$$;
create or replace function fin_can_read() returns boolean language sql stable security definer set search_path = public as $$ select fin_role() is not null $$;
create or replace function fin_can_edit() returns boolean language sql stable security definer set search_path = public as $$ select fin_role() in ('master','admin') $$;
grant execute on function fin_role(), fin_can_read(), fin_can_edit() to authenticated;

-- Finances' own tables
drop policy if exists m on fin_expenses;
drop policy if exists fin_read on fin_expenses;  create policy fin_read on fin_expenses for select using (fin_can_read());
drop policy if exists fin_write on fin_expenses; create policy fin_write on fin_expenses for all using (fin_can_edit()) with check (fin_can_edit());
drop policy if exists m on fin_goals;
drop policy if exists fin_read on fin_goals;     create policy fin_read on fin_goals for select using (fin_can_read());
drop policy if exists fin_master on fin_goals;   create policy fin_master on fin_goals for all using (is_master()) with check (is_master());
drop policy if exists m on fin_settings;
drop policy if exists fin_read on fin_settings;  create policy fin_read on fin_settings for select using (fin_can_read());
drop policy if exists fin_master on fin_settings; create policy fin_master on fin_settings for all using (is_master()) with check (is_master());
drop policy if exists m on fin_item_rules;
drop policy if exists fin_read on fin_item_rules; create policy fin_read on fin_item_rules for select using (fin_can_read());
drop policy if exists fin_master on fin_item_rules; create policy fin_master on fin_item_rules for all using (is_master()) with check (is_master());

-- what the reports read from the rest of the portal (sales, spice orders at recipe cost, stock): read only
drop policy if exists fin_read on toast_daily;       create policy fin_read on toast_daily for select using (fin_can_read());
drop policy if exists fin_read on orders;            create policy fin_read on orders for select using (fin_can_read());
drop policy if exists fin_read on order_lines;       create policy fin_read on order_lines for select using (fin_can_read());
drop policy if exists fin_read on ingredients;       create policy fin_read on ingredients for select using (fin_can_read());
drop policy if exists fin_read on ingredient_prices; create policy fin_read on ingredient_prices for select using (fin_can_read());
drop policy if exists fin_read on recipes;           create policy fin_read on recipes for select using (fin_can_read());
drop policy if exists fin_read on recipe_lines;      create policy fin_read on recipe_lines for select using (fin_can_read());
drop policy if exists fin_read on ingredient_stock;  create policy fin_read on ingredient_stock for select using (fin_can_read());
drop policy if exists fin_read on westlake_stock;    create policy fin_read on westlake_stock for select using (fin_can_read());   -- behind production_list

-- permissions: save_person now also sets the Finances role (only the master account can call it)
create or replace function save_person(p_email text, p_name text, p_store text, p_active boolean, p_prod text, p_eval text, p_inv text, p_fin text)
returns void language plpgsql security definer set search_path = public as $$
declare v_email text := lower(trim(p_email));
begin
  if not is_master() then raise exception 'Only the master account can change permissions.'; end if;
  if p_fin is not null and p_fin not in ('admin','viewer') then raise exception 'Unknown Finances role.'; end if;
  perform save_person(p_email, p_name, p_store, p_active, p_prod, p_eval, p_inv);
  if p_fin is null then
    delete from user_modules where email = v_email and module_key = 'finances';
    delete from fin_roles where email = v_email;
  else
    insert into user_modules(email, module_key) values (v_email, 'finances') on conflict do nothing;
    insert into fin_roles(email, role) values (v_email, p_fin) on conflict (email) do update set role = excluded.role;
  end if;
end $$;
grant execute on function save_person(text, text, text, boolean, text, text, text, text) to authenticated;

update modules set description = 'P&L report, sales, labor, food cost, goals and analytics.' where key = 'finances';
