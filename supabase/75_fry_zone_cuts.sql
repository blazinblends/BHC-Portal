-- 75: demand-zone cuts per store, worked out the same way as the Fry Planner engine (zoneCuts in fryEngine2.js):
-- the same weekday of the last N weeks, every hour from the day's first to its last chicken order (empty hours too),
-- orders with chicken per hour; slow = 25th percentile, busy = 75th. Master only (Fry Planner settings).
create or replace function fry_zone_cuts(p_date date default (now() at time zone 'America/Chicago')::date, p_weeks int default 8)
returns table(store_code text, slow int, busy int, hours int)
language sql stable security definer set search_path = public as $$
  with d as (select (p_date - 7 * i) dd from generate_series(1, p_weeks) i),
  o as (select l.store_code, l.business_date, l.order_guid, min(l.t) t
        from toast_order_lines l join fry_items f on f.item_name = l.item_name and f.pieces > 0
        where l.business_date in (select dd from d) and l.qty > 0 and is_master()
        group by 1, 2, 3),
  h as (select o.store_code, o.business_date, floor(extract(epoch from (o.t - (o.business_date::timestamp at time zone 'America/Chicago'))) / 3600)::int hr from o),
  rng as (select h.store_code, h.business_date, min(hr) a, max(hr) b from h group by 1, 2),
  grid as (select r.store_code, r.business_date, g hr from rng r, generate_series(r.a, r.b) g),
  cnt as (select g.store_code, g.business_date, g.hr, count(h.hr) n from grid g
          left join h on h.store_code = g.store_code and h.business_date = g.business_date and h.hr = g.hr group by 1, 2, 3)
  select store_code, (percentile_disc(0.25) within group (order by n))::int, (percentile_disc(0.75) within group (order by n))::int, count(*)::int
  from cnt group by 1 order by 1
$$;
grant execute on function fry_zone_cuts(date, int) to authenticated;
