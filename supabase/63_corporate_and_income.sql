-- 63: Corporate expenses and Other income (Rafael, Dec 27 2026)
--   fin_expenses.corporate: a management / office expense. It belongs to no store: it stays out of every store's P&L
--     and shows on the company total as "Corporate overhead", below the stores' operating profit.
--   fin_income: money that comes in outside Toast (catering paid by check, a refund, a supplier rebate...).
--     It is added to the store's net sales as "Other income"; no store = company-wide, shared by the stores by sales.
alter table fin_expenses add column if not exists corporate boolean not null default false;
create table if not exists fin_income (
  id          bigserial primary key,
  store_code  text references stores(code),
  received_on date not null,
  source      text not null,
  amount      numeric(12,2) not null,
  note        text,
  by_email    text not null default me_email(),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists fin_income_day on fin_income(received_on);
alter table fin_income enable row level security;
drop policy if exists fin_read on fin_income;  create policy fin_read on fin_income for select using (fin_can_read());
drop policy if exists fin_write on fin_income; create policy fin_write on fin_income for all using (fin_can_edit()) with check (fin_can_edit());
create or replace function fin_report_data(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d jsonb; e jsonb; c jsonb; i jsonb;
begin
  if not fin_can_read() then raise exception 'No access to Finances.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('store_code', store_code, 'business_date', business_date, 'net_sales', net_sales,
           'third_party_sales', third_party_sales, 'orders', orders, 'labor_hours', labor_hours, 'labor_cost', labor_cost)
           order by business_date, store_code), '[]') into d
    from toast_daily where business_date between p_from and p_to;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'store_code', store_code, 'spent_on', spent_on, 'vendor', vendor, 'category', category,
           'amount', amount, 'invoice_no', invoice_no, 'source', source, 'note', note, 'corporate', corporate) order by spent_on desc, id desc), '[]') into e
    from fin_expenses where spent_on between p_from and p_to;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'store_code', store_code, 'received_on', received_on, 'source', source,
           'amount', amount, 'note', note) order by received_on desc, id desc), '[]') into i
    from fin_income where received_on between p_from and p_to;
  -- each order line costed once (materialized: inlined, it was costed again for every order)
  with o as materialized (
    select o.id, o.store_code, (coalesce(o.delivered_at, o.received_at, o.shipped_at) at time zone 'America/Chicago')::date as day
      from orders o
     where o.cancelled_at is null and o.status <> 'Cancelled'
       and o.placed_at >= (p_from - 45)::timestamptz and o.placed_at <= (p_to + 2)::timestamptz
  ), l as materialized (
    select o.id, o.store_code, o.day, coalesce(l.final_qty, l.actual_qty, 0) q,
           case when coalesce(l.final_qty, l.actual_qty, 0) <> 0 then fin_product_unit_cost(l.product_id, o.day) end u
      from o join order_lines l on l.order_id = o.id
     where o.day between p_from and p_to
  ), per as (
    select id, store_code, day, round(coalesce(sum(q * u) filter (where q <> 0 and u is not null), 0), 2) amount,
           count(*) filter (where q <> 0 and u is null) missing
      from l group by id, store_code, day
  )
  select coalesce(jsonb_agg(jsonb_build_object('spent_on', day, 'store_code', store_code, 'category', 'spices', 'amount', amount, 'missing', missing)), '[]') into c from per;
  return jsonb_build_object('days', d, 'exps', e, 'charges', c, 'income', i);
end $$;
grant execute on function fin_report_data(date, date) to authenticated;
