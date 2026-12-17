-- 04_viewer.sql : read-only "Viewer" role (owners): sees everything, can change nothing
alter table app_users add column if not exists is_viewer boolean not null default false;

create or replace function can_view_all() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_production or is_admin or is_viewer from app_users where email = me_email() and active), false)
$$;
grant execute on function can_view_all() to authenticated;

drop policy if exists read_orders on orders;
create policy read_orders on orders for select using (can_view_all() or store_code = my_store());
drop policy if exists read_lines on order_lines;
create policy read_lines on order_lines for select
  using (exists (select 1 from orders o where o.id = order_id and (can_view_all() or o.store_code = my_store())));
drop policy if exists read_events on order_events;
create policy read_events on order_events for select
  using (exists (select 1 from orders o where o.id = order_id and (can_view_all() or o.store_code = my_store())));
drop policy if exists read_stock on westlake_stock;
create policy read_stock on westlake_stock for select using (can_view_all());
drop policy if exists read_self on app_users;
create policy read_self on app_users for select using (email = me_email() or is_admin() or can_view_all());
-- All changes still go through is_admin() / is_production() checks, so viewers cannot edit anything.
