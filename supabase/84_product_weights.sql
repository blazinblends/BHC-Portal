-- 84: weight of one unit (bag, bucket) of each product, from its recipe: total weight ÷ portions. Volume lines go
-- through the ingredient's "weight of 1 cup" (approximate). Readable by everyone who sees the production list,
-- including people who can't see costs. Always from the current recipe, so it follows recipe changes.
create or replace function product_unit_weights() returns table (product_id int, lb numeric, approx boolean)
language sql stable security definer set search_path = public as $$
  select r.product_id,
         round(sum(case
           when l.unit in ('lb','oz','kg','g') then l.qty * case l.unit when 'lb' then 16 when 'oz' then 1 when 'kg' then 35.274 else 0.035274 end / 16
           when l.unit in ('gal','qt','cup','fl_oz','l','ml') and i.cup_weight_oz is not null
             then l.qty * case l.unit when 'gal' then 128 when 'qt' then 32 when 'cup' then 8 when 'fl_oz' then 1 when 'l' then 33.814 else 0.033814 end / 8 * i.cup_weight_oz / 16
           else 0 end) / r.batch_yield, 2) as lb,
         bool_or(l.unit not in ('lb','oz','kg','g')) as approx
    from recipes r join recipe_lines l on l.product_id = r.product_id left join ingredients i on i.id = l.ingredient_id
   where r.batch_yield > 0
   group by r.product_id, r.batch_yield
$$;
grant execute on function product_unit_weights() to authenticated;
