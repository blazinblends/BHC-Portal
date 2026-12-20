-- 23_fry_planner.sql : Fry Planner (master only, test)
-- Item sales per store, day and hour (from Toast orders), and how many chicken pieces / fry portions each item uses.
create table if not exists toast_item_hours (
  store_code    text not null references stores(code),
  business_date date not null,
  hour          smallint not null,           -- 0-23, store time (America/Chicago)
  item_name     text not null,
  is_modifier   boolean not null default false,
  qty           numeric not null,
  primary key (store_code, business_date, hour, item_name, is_modifier)
);
create index if not exists toast_item_hours_day on toast_item_hours(business_date, store_code);
alter table toast_item_hours enable row level security;
drop policy if exists r on toast_item_hours;
create policy r on toast_item_hours for select using (is_master());

alter table toast_daily add column if not exists items_synced boolean not null default false;

create table if not exists fry_items (
  item_name  text primary key,
  pieces     numeric not null default 0,   -- chicken pieces in one of this item
  fries      numeric not null default 0,   -- fry portions in one of this item
  updated_at timestamptz not null default now()
);
create table if not exists fry_settings (
  id               int primary key default 1 check (id = 1),
  chicken_cook     numeric not null default 7,    -- minutes in the fryer
  chicken_hold     numeric not null default 20,   -- max minutes in the warmer
  chicken_overlap  numeric not null default 50,   -- % of life the old batch still has when the new one arrives
  chicken_min      numeric not null default 2,    -- smallest batch (pieces)
  chicken_max      numeric,                       -- biggest batch that fits (pieces); empty = no limit
  fries_cook       numeric not null default 3,
  fries_hold       numeric not null default 7,
  fries_overlap    numeric not null default 50,
  fries_min        numeric not null default 1,    -- portions
  fries_per_basket numeric,                       -- portions in one basket; empty = show portions only
  handling         numeric not null default 1     -- minutes from fryer to warmer
);
insert into fry_settings(id) values (1) on conflict do nothing;
alter table fry_items enable row level security;
alter table fry_settings enable row level security;
drop policy if exists m on fry_items;  create policy m on fry_items for all using (is_master()) with check (is_master());
drop policy if exists m on fry_settings; create policy m on fry_settings for all using (is_master()) with check (is_master());

-- store opening hours by weekday: {"mon":{"open":"10:30","close":"22:00"}, ...}; from Toast or typed in the store's card
alter table stores add column if not exists hours jsonb;
