-- 22_toast_tickets.sql : one row per Toast order with an estimated ticket time (Toast Lab → Ticket Times)
-- Estimated from the orders API: first item sent → last item marked READY on the KDS
-- (Toast's exact kitchen export needs the Pro plan).
create table if not exists toast_tickets (
  store_code     text not null references stores(code),
  business_date  date not null,
  order_guid     text not null,
  opened_at      timestamptz,
  started_at     timestamptz,
  ready_at       timestamptz,
  seconds        int,
  items          int,
  dining_option  text,
  source         text,
  primary key (store_code, order_guid)
);
create index if not exists toast_tickets_day on toast_tickets(business_date, store_code);
alter table toast_tickets enable row level security;
drop policy if exists r on toast_tickets;
create policy r on toast_tickets for select using (is_master());
alter table toast_daily add column if not exists ticket_source text;   -- 'kitchen' (exact) or 'orders' (estimated)
