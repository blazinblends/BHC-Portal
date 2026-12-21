-- 33_order_history.sql : which days' orders were brought (order by order), including closed days, for longer history
create table if not exists toast_order_days (
  store_code    text not null,
  business_date date not null,
  orders        int not null default 0,
  synced_at     timestamptz not null default now(),
  primary key (store_code, business_date)
);
alter table toast_order_days enable row level security;
drop policy if exists m on toast_order_days;
create policy m on toast_order_days for select using (is_master());
-- days already brought
insert into toast_order_days (store_code, business_date, orders)
  select store_code, business_date, count(distinct order_guid) from toast_order_lines group by 1, 2
on conflict do nothing;
