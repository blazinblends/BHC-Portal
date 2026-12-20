-- 21_toast.sql : Toast connection (Workspace → Integrations, master only)
-- Each store is linked to its Toast location; a sync saves one row per store per business day.
alter table stores add column if not exists toast_guid text;

create table if not exists toast_daily (
  store_code      text not null references stores(code),
  business_date   date not null,
  net_sales       numeric,      -- sum of check amounts (after discounts, before tax and tip), voids excluded
  orders          int,
  labor_hours     numeric,      -- regular + overtime hours from time entries
  labor_cost      numeric,      -- regular x wage + overtime x wage x 1.5
  tickets         int,          -- kitchen tickets with a fulfilled time (needs KDS)
  ticket_avg_sec  numeric,      -- average fired → fulfilled time per ticket
  notes           text,         -- what could not be read (e.g. kitchen data not available)
  synced_at       timestamptz not null default now(),
  primary key (store_code, business_date)
);
alter table toast_daily enable row level security;
drop policy if exists r on toast_daily;
create policy r on toast_daily for select using (is_master());
-- written only by the toast-sync server function (service role)
