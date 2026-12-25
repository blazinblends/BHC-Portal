-- 49_finances.sql : Finances module (management only, master account).
-- Sales and labor come from Toast (toast_daily). Purchases and expenses are recorded here
-- (by hand for now; later read from the purchases mailbox and the credit card alerts).
insert into modules (key, name, description, icon, sort, active)
values ('finances', 'Finances', 'P&L report, sales, labor, food cost, goals and analytics. Management only.', 'wallet', 90, true)
on conflict (key) do update set name = excluded.name, description = excluded.description, icon = excluded.icon;

-- one row per invoice, bill or card charge
create table if not exists fin_expenses (
  id           bigserial primary key,
  store_code   text references stores(code),        -- null = the whole company (shared cost)
  spent_on     date not null,
  vendor       text not null,
  category     text not null check (category in ('food','beverage','packaging','rent','utilities','repairs','marketing','supplies','fees','other')),
  amount       numeric(12,2) not null check (amount >= 0),
  invoice_no   text,
  source       text not null default 'manual' check (source in ('manual','email','card','import')),
  note         text,
  by_email     text not null default me_email(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists fin_expenses_day on fin_expenses(spent_on);
alter table fin_expenses enable row level security;
drop policy if exists m on fin_expenses;
create policy m on fin_expenses for all using (is_master()) with check (is_master());

-- goals: scope 'ALL' (the whole company) or a store code
create table if not exists fin_goals (
  scope       text not null,
  metric      text not null check (metric in ('sales_week','avg_ticket','food_pct','labor_pct','prime_pct','profit_pct')),
  target      numeric not null,
  updated_at  timestamptz not null default now(),
  primary key (scope, metric)
);
alter table fin_goals enable row level security;
drop policy if exists m on fin_goals;
create policy m on fin_goals for all using (is_master()) with check (is_master());

-- settings: payroll taxes and benefits on top of Toast wages
create table if not exists fin_settings (
  id                 int primary key default 1 check (id = 1),
  labor_burden_pct   numeric not null default 0,
  updated_at         timestamptz not null default now()
);
insert into fin_settings (id) values (1) on conflict do nothing;
alter table fin_settings enable row level security;
drop policy if exists m on fin_settings;
create policy m on fin_settings for all using (is_master()) with check (is_master());
