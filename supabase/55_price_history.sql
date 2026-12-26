-- 55_price_history.sql : each ingredient price keeps the pack it was bought in, and costs use the price of the day,
-- so new invoice prices don't change what past spice orders were charged.
alter table ingredient_prices add column if not exists pack_qty numeric, add column if not exists pack_unit text, add column if not exists pack_desc text;
update ingredient_prices p set pack_qty = i.pack_qty, pack_unit = i.pack_unit, pack_desc = i.pack_desc
  from ingredients i where i.id = p.ingredient_id and p.pack_qty is null;

-- recipe cost of one unit of a product with the prices in effect on p_day (null = today's prices)
drop function if exists fin_product_unit_cost(int);
create or replace function fin_product_unit_cost(p_product int, p_day date default null) returns numeric language plpgsql stable security definer set search_path = public as $$
declare r record; tot numeric := 0; yld numeric; pk record; uk record; base numeric; pr record;
begin
  select batch_yield into yld from recipes where product_id = p_product;
  if coalesce(yld, 0) <= 0 then return null; end if;
  for r in select l.qty, l.unit, i.pack_qty, i.pack_unit, i.cup_weight_oz, i.id ing from recipe_lines l join ingredients i on i.id = l.ingredient_id where l.product_id = p_product loop
    select q.price * (1 + coalesce(q.tax_pct, 0) / 100) pc, coalesce(q.pack_qty, r.pack_qty) pq, coalesce(q.pack_unit, r.pack_unit) pu into pr
      from ingredient_prices q where q.ingredient_id = r.ing
      order by (p_day is null or coalesce(q.bought_on, '0001-01-01') <= p_day) desc,
               case when p_day is null or coalesce(q.bought_on, '0001-01-01') <= p_day then coalesce(q.bought_on, '0001-01-01') end desc nulls last,
               case when p_day is null or coalesce(q.bought_on, '0001-01-01') <= p_day then q.created_at end desc nulls last,
               coalesce(q.bought_on, '0001-01-01'), q.created_at
      limit 1;
    if pr.pc is null then return null; end if;
    select * into pk from fin_unit(pr.pu); select * into uk from fin_unit(r.unit);
    if pk is null or uk is null then return null; end if;
    base := r.qty * uk.f;
    if uk.kind <> pk.kind then
      if r.cup_weight_oz is null or uk.kind = 'e' or pk.kind = 'e' then return null; end if;
      base := case when uk.kind = 'v' then base / 8 * r.cup_weight_oz else base / r.cup_weight_oz * 8 end;
    end if;
    tot := tot + pr.pc / (pr.pq * pk.f) * base;
  end loop;
  return tot / yld;
end $$;
create or replace function eval_food_cost(p_store text, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare fee numeric; s numeric; s_all numeric; app numeric; days int; nd int; own numeric; shared numeric; spice numeric; n int; rev numeric;
begin
  if not (eval_can_score() or eval_is_admin() or is_master()) then return null; end if;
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
grant execute on function eval_food_cost(text, date, date) to authenticated;

-- data (2026-12-26): new Webstaurant prices with their invoice dates; black pepper, lemon pepper and sea salt packs corrected
-- (paprika 76.99, cumin 62.99, black pepper 139.99 / 4×5 lb, cayenne 68.49, habanero 47.49, scorpion 122.49, reaper 118.49,
--  lemon pepper 118.99 / 4×7 lb, sea salt 35.50 / 25 lb bulk, garlic 96.99). Worcestershire left as it was.
