-- 24_fry_station.sql : Fry Station (master only, test)
-- What the fryer cook records: each drop into the fryer, pieces thrown away, and warmer counts.
create table if not exists fry_events (
  id            bigserial primary key,
  store_code    text not null references stores(code),
  business_date date not null,
  kind          text not null check (kind in ('chicken','fries')),
  type          text not null check (type in ('drop','waste','count')),
  qty           numeric not null check (qty >= 0),
  at            timestamptz not null default now(),
  by_email      text default (auth.jwt() ->> 'email'),
  note          text
);
create index if not exists fry_events_day on fry_events(store_code, business_date);
alter table fry_events enable row level security;
drop policy if exists m on fry_events;
create policy m on fry_events for all using (is_master()) with check (is_master());
