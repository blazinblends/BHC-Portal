-- 59_finances_goals.sql : goals are a monthly net-sales goal per store, and the company's % goals.
-- Average ticket and weekly sales are no longer goals.
-- The % goals come from Rafael's Stores Report (GOAL row: vendors 32.6% food, labor 20%, food + labor < 60% incl. the
-- 7.5% app fee), turned to the portal's basis: % of net sales after the delivery apps' commission (about 93% of Toast sales).
delete from fin_goals where metric in ('sales_week', 'avg_ticket');
alter table fin_goals drop constraint if exists fin_goals_metric_check;
alter table fin_goals add constraint fin_goals_metric_check check (metric in ('sales_month','food_pct','labor_pct','prime_pct','profit_pct'));
insert into fin_goals (scope, metric, target) values
  ('ALL', 'food_pct', 35), ('ALL', 'labor_pct', 21.5), ('ALL', 'prime_pct', 56.5), ('ALL', 'profit_pct', 15)
on conflict (scope, metric) do update set target = excluded.target, updated_at = now();
