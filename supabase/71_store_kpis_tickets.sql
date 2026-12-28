-- 71: store_kpis also returns today's live ticket times (all orders and drive-thru) and the Speed of Service goals
-- live ticket times are counted by toast-sync's 'today' run (every 5 min) from the day's orders
alter table toast_today add column if not exists tt_n int, add column if not exists tt_avg int, add column if not exists tt_dt_n int, add column if not exists tt_dt_avg int;
create or replace function store_kpis(p_store text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare st text; t record; fee numeric; burden numeric; rev numeric; today date; w1 date; w0 date; f jsonb; inv date; gf numeric; gl numeric; sg numeric; sg2 numeric;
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
  select target, target2 into sg, sg2 from eval_aspects where kind = 'speed' and active order by locked desc limit 1;
  return jsonb_build_object(
    'tt_avg', t.tt_avg, 'tt_n', t.tt_n, 'tt_dt_avg', t.tt_dt_avg, 'tt_dt_n', t.tt_dt_n, 'tt_goal', sg, 'tt_dt_goal', sg2,
    'food_goal', gf, 'labor_goal', gl,
    'store', st,
    'labor_pct', case when t.store_code is not null and rev > 0 then round(100 * t.labor_cost * (1 + burden / 100) / rev, 1) end,
    'labor_day', t.business_date, 'labor_at', t.updated_at, 'clocked_in', t.clocked_in, 'has_sales', rev > 0,
    'food_pct', f->'food_pct', 'week_from', w0, 'week_to', w1, 'invoices_through', inv);
end $$;
grant execute on function store_kpis(text) to authenticated;
