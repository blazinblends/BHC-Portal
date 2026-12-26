-- 54_eval_food_cost.sql : the store's Food Cost % for a scorecard, worked out the same way as Finances
-- (food + beverage + packaging + spices & sauces, on net sales = Toast sales minus the delivery apps' commission).
-- Spices & sauces from the portal orders are charged at recipe cost, as in Finances (src/cost.js).

-- unit → [kind, factor to its base]: weight in oz, volume in fl oz, count in each
create or replace function fin_unit(u text) returns table(kind text, f numeric) language sql immutable as $$
  select * from (values ('lb','w',16::numeric),('oz','w',1),('kg','w',35.274),('g','w',0.035274),
    ('gal','v',128),('qt','v',32),('cup','v',8),('fl_oz','v',1),('l','v',33.814),('ml','v',0.033814),('each','e',1)) t(u, kind, f)
  where t.u = fin_unit.u
$$;

-- recipe cost of one unit of a product (null when a price, a unit conversion or the yield is missing)
create or replace function fin_product_unit_cost(p_product int) returns numeric language plpgsql stable security definer set search_path = public as $$
declare r record; tot numeric := 0; yld numeric; pk record; uk record; base numeric; pc numeric;
begin
  select batch_yield into yld from recipes where product_id = p_product;
  if coalesce(yld, 0) <= 0 then return null; end if;
  for r in select l.qty, l.unit, i.pack_qty, i.pack_unit, i.cup_weight_oz, i.id ing from recipe_lines l join ingredients i on i.id = l.ingredient_id where l.product_id = p_product loop
    select price * (1 + coalesce(tax_pct, 0) / 100) into pc from ingredient_prices where ingredient_id = r.ing order by bought_on desc nulls last, created_at desc limit 1;
    if pc is null then return null; end if;
    select * into pk from fin_unit(r.pack_unit); select * into uk from fin_unit(r.unit);
    if pk is null or uk is null then return null; end if;
    base := r.qty * uk.f;
    if uk.kind <> pk.kind then
      if r.cup_weight_oz is null or uk.kind = 'e' or pk.kind = 'e' then return null; end if;
      base := case when uk.kind = 'v' then base / 8 * r.cup_weight_oz else base / r.cup_weight_oz * 8 end;
    end if;
    tot := tot + pc / (r.pack_qty * pk.f) * base;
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
