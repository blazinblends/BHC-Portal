-- 57_store_kpis.sql : what a store manager sees of their own store on the portal home
--   Labor %, live: today's sales and the hours of the people clocked in, read from Toast every 5 minutes (toast_today)
--   Food cost %, last closed week (Mon–Sun), worked out as in Finances, with the date of the last invoice loaded
-- Only their own store; no dollars are returned.

create table if not exists toast_today (
  store_code text primary key references stores(code) on delete cascade,
  business_date date not null,
  net_sales numeric, third_party_sales numeric, labor_cost numeric, labor_hours numeric, clocked_in int,
  updated_at timestamptz not null default now(),
  note text
);
alter table toast_today enable row level security;   -- read only through store_kpis()

-- the Finances food-cost math without the scorecard permission check: for other functions only
create or replace function fin_food_cost_core(p_store text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare fee numeric; s numeric; s_all numeric; app numeric; days int; nd int; own numeric; shared numeric; spice numeric; n int; rev numeric;
begin
  select coalesce(delivery_fee_pct, 30) into fee from fin_settings where id = 1;
  select coalesce(sum(net_sales), 0), coalesce(sum(third_party_sales), 0), count(distinct business_date) into s, app, days
    from toast_daily where store_code = p_store and business_date between p_from and p_to;
  select coalesce(sum(net_sales), 0) into s_all from toast_daily where business_date between p_from and p_to;
  nd := (least(p_to, (now() at time zone 'America/Chicago')::date - 1) - p_from) + 1;
  select coalesce(sum(amount), 0), count(*) into own, n from fin_expenses
    where store_code = p_store and spent_on between p_from and p_to and category in ('food', 'beverage', 'packaging', 'spices');
  select coalesce(sum(amount), 0) into shared from fin_expenses
    where store_code is null and spent_on between p_from and p_to and category in ('food', 'beverage', 'packaging', 'spices');
  select coalesce(sum(coalesce(l.final_qty, l.actual_qty, 0) * fin_product_unit_cost(l.product_id, (coalesce(o.delivered_at, o.received_at, o.shipped_at) at time zone 'America/Chicago')::date)), 0) into spice
    from orders o join order_lines l on l.order_id = o.id
   where o.store_code = p_store and o.cancelled_at is null and o.status <> 'Cancelled'
     and (coalesce(o.delivered_at, o.received_at, o.shipped_at) at time zone 'America/Chicago')::date between p_from and p_to;
  rev := s - app * fee / 100;
  return jsonb_build_object(
    'food_pct', case when rev > 0 and (n > 0 or spice > 0) then round(100 * (own + spice + case when s_all > 0 then shared * s / s_all else 0 end) / rev, 1) end,
    'food_cost', round(own + spice + case when s_all > 0 then shared * s / s_all else 0 end, 2),
    'net_sales', round(rev, 2), 'gross_sales', round(s, 2), 'app_fee', round(app * fee / 100, 2),
    'purchases', n, 'days_loaded', days, 'days', greatest(nd, 0));
end $$;
revoke execute on function fin_food_cost_core(text, date, date) from public, anon, authenticated;

create or replace function store_kpis(p_store text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st text; t record; fee numeric; burden numeric; rev numeric; today date; w1 date; w0 date; f jsonb; inv date;
begin
  st := case when p_store is not null and is_master() then p_store else my_store() end;
  if st is null then return null; end if;
  select coalesce(delivery_fee_pct, 30), coalesce(labor_burden_pct, 0) into fee, burden from fin_settings where id = 1;
  today := (now() at time zone 'America/Chicago')::date;
  select * into t from toast_today where store_code = st;
  rev := coalesce(t.net_sales, 0) - coalesce(t.third_party_sales, 0) * fee / 100;
  w1 := date_trunc('week', today)::date - 1; w0 := w1 - 6;     -- last week, Monday to Sunday
  f := fin_food_cost_core(st, w0, w1);
  select max(spent_on) into inv from fin_expenses where store_code = st and category in ('food', 'beverage', 'packaging');
  return jsonb_build_object(
    'store', st,
    'labor_pct', case when t.store_code is not null and rev > 0 then round(100 * t.labor_cost * (1 + burden / 100) / rev, 1) end,
    'labor_day', t.business_date, 'labor_at', t.updated_at, 'clocked_in', t.clocked_in, 'has_sales', rev > 0,
    'food_pct', f->'food_pct', 'week_from', w0, 'week_to', w1, 'invoices_through', inv);
end $$;
grant execute on function store_kpis(text) to authenticated;
