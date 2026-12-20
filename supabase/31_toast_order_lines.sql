-- 31_toast_order_lines.sql : each order's items with the minute it came in (for testing the Fry Planner minute by minute)
create table if not exists toast_order_lines (
  store_code    text not null,
  business_date date not null,
  order_guid    text not null,
  t             timestamptz not null,
  item_name     text not null,
  is_modifier   boolean not null default false,
  qty           numeric not null,
  primary key (store_code, business_date, order_guid, item_name, is_modifier)
);
alter table toast_order_lines enable row level security;
drop policy if exists m on toast_order_lines;
create policy m on toast_order_lines for select using (is_master());
alter table toast_daily add column if not exists orders_synced boolean not null default false;
