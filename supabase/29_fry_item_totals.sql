-- 29_fry_item_totals.sql : items sold since a date, added up in the database (Fry Planner → Settings → Items)
create or replace function fry_item_totals(p_from date)
returns table(item_name text, is_modifier boolean, qty numeric)
language sql stable security invoker as $$
  select item_name, bool_or(is_modifier), sum(qty) from toast_item_hours
  where business_date >= p_from group by item_name order by 3 desc
$$;
grant execute on function fry_item_totals(date) to authenticated;
