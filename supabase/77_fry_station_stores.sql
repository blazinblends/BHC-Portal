-- 77: the Fry Station goes to the stores. fry_settings.station_stores = the stores that use it (starts with Ryan St);
-- fries_on = whether the station shows fries too (off: chicken only).
-- A store that is on can open its own station with its store account: it reads its own Toast history and the
-- fryer settings, and writes its own drops, counts and waste. Everything else stays master only.
alter table fry_settings add column if not exists station_stores text[] not null default '{BHC002}',
  add column if not exists fries_on boolean not null default false;

create or replace function fry_station_ok(p text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select p = any(station_stores) from fry_settings where id = 1), false)
$$;
-- may the signed-in account run the station of this store? (the master always; a store account only its own store, when it is on)
create or replace function fry_can_station(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select is_master() or (p_store is not null and p_store = my_store() and fry_station_ok(p_store))
$$;
-- the store whose station the signed-in account may open (null = none)
create or replace function fry_station_mine() returns text
language sql stable security definer set search_path = public as $$
  select case when my_store() is not null and fry_station_ok(my_store()) then my_store() end
$$;
grant execute on function fry_station_ok(text), fry_can_station(text), fry_station_mine() to authenticated;

drop policy if exists st on fry_settings;      create policy st on fry_settings for select using ((select fry_station_mine()) is not null);
drop policy if exists st on fry_items;         create policy st on fry_items for select using ((select fry_station_mine()) is not null);
drop policy if exists st on toast_order_days;  create policy st on toast_order_days for select using (store_code = (select fry_station_mine()));
drop policy if exists st on toast_order_lines; create policy st on toast_order_lines for select using (store_code = (select fry_station_mine()));
drop policy if exists st on toast_item_hours;  create policy st on toast_item_hours for select using (store_code = (select fry_station_mine()));
drop policy if exists st on toast_daily;       create policy st on toast_daily for select using (store_code = (select fry_station_mine()));
drop policy if exists st on fry_events;        create policy st on fry_events for all using (store_code = (select fry_station_mine())) with check (store_code = (select fry_station_mine()));

-- per store: which parts of the station it shows (fries_on above is no longer used)
alter table fry_settings add column if not exists station_chicken text[] not null default '{BHC002}',
  add column if not exists station_fries text[] not null default '{}';
