-- 53_finances_spices_history.sql : spices & sauces charged to each store before the portal's spice orders (Jan–Oct 2026),
-- taken from the Corporate P&L report (one row per store and month, on the month's last day). From November on
-- Finances charges them automatically from the Production orders, so these stop at October.
alter table fin_expenses drop constraint if exists fin_expenses_category_check;
alter table fin_expenses add constraint fin_expenses_category_check check (category in
  ('food','beverage','packaging','spices','production','rent','utilities','repairs','marketing','supplies','fees','equipment','other'));
-- data: 51 rows, $116,310.26, vendor 'Production (spices & sauces)', source 'import' (loaded 2026-12-26)
