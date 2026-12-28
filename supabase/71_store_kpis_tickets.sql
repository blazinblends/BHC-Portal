-- 71: store_kpis also returns today's live ticket times (all orders and drive-thru): % of orders within the
--     Speed of Service goal time (the goal is a % within a time, e.g. 80% within 8:00) and the average
-- live ticket times are counted by toast-sync's 'today' run (every 5 min) from the day's orders
alter table toast_today add column if not exists tt_n int, add column if not exists tt_avg int, add column if not exists tt_dt_n int, add column if not exists tt_dt_avg int,
  add column if not exists tt_in int, add column if not exists tt_dt_in int,
  add column if not exists tt_last5 int;   -- average of the last 5 orders ready   -- orders ready within the Speed of Service goal time
create or replace function store_kpis(p_store text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st text; t record; fee numeric; burden numeric; rev numeric; today date; w1 date; w0 date; f jsonb; inv date; gf numeric; gl numeric; sg numeric; sg2 numeric; sp numeric; sp2 numeric;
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
  -- the store's own goal, else the company's
  select coalesce((select target from fin_goals where scope = st and metric = 'food_pct'), (select target from fin_goals where scope = 'ALL' and metric = 'food_pct')) into gf;
  select coalesce((select target from fin_goals where scope = st and metric = 'labor_pct'), (select target from fin_goals where scope = 'ALL' and metric = 'labor_pct')) into gl;
  select target, target2, target_pct, target_pct2 into sg, sg2, sp, sp2 from eval_aspects where kind = 'speed' and active order by locked desc limit 1;
  return jsonb_build_object(
    'tt_avg', t.tt_avg, 'tt_last5', t.tt_last5, 'tt_n', t.tt_n, 'tt_dt_avg', t.tt_dt_avg, 'tt_dt_n', t.tt_dt_n, 'tt_goal', sg, 'tt_dt_goal', sg2, 'tt_goal_pct', sp, 'tt_dt_goal_pct', sp2,
    'tt_pct', case when t.tt_n > 0 then round(100.0 * t.tt_in / t.tt_n) end, 'tt_dt_pct', case when t.tt_dt_n > 0 then round(100.0 * t.tt_dt_in / t.tt_dt_n) end,
    'food_goal', gf, 'labor_goal', gl,
    'store', st,
    'labor_pct', case when t.store_code is not null and rev > 0 then round(100 * t.labor_cost * (1 + burden / 100) / rev, 1) end,
    'labor_day', t.business_date, 'labor_at', t.updated_at, 'clocked_in', t.clocked_in, 'has_sales', rev > 0,
    'food_pct', f->'food_pct', 'week_from', w0, 'week_to', w1, 'invoices_through', inv);
end $$;
grant execute on function store_kpis(text) to authenticated;
