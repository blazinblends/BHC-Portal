-- 60_fin_report_data.sql : everything a Finances report needs, in one call, worked out in the database:
--   days    : Toast sales and labor per store and day
--   exps    : purchases and expenses (the columns the reports and the expense list use)
--   charges : each spice & sauce order at recipe cost with the prices of the day it shipped / was delivered
--             (the same math as src/cost.js; missing = lines whose recipe cost can't be worked out)
-- Before, the browser made ~15 requests in a row and costed every order itself.
create or replace function fin_report_data(p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare d jsonb; e jsonb; c jsonb;
begin
  if not fin_can_read() then raise exception 'No access to Finances.'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('store_code', store_code, 'business_date', business_date, 'net_sales', net_sales,
           'third_party_sales', third_party_sales, 'orders', orders, 'labor_hours', labor_hours, 'labor_cost', labor_cost)
           order by business_date, store_code), '[]') into d
    from toast_daily where business_date between p_from and p_to;
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'store_code', store_code, 'spent_on', spent_on, 'vendor', vendor, 'category', category,
           'amount', amount, 'invoice_no', invoice_no, 'source', source, 'note', note) order by spent_on desc, id desc), '[]') into e
    from fin_expenses where spent_on between p_from and p_to;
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
  return jsonb_build_object('days', d, 'exps', e, 'charges', c);
end $$;
grant execute on function fin_report_data(date, date) to authenticated;
