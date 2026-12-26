-- 51_finances_pfg.sql : PFG (Performance Foodservice) invoice history import
-- Credits, rebates and adjustments are negative amounts, so the amount check is dropped.
alter table fin_expenses drop constraint if exists fin_expenses_amount_check;
-- sauce-production ingredients bought from PFG always go to Production & Supply (Rafael, Dec 25 2026)
-- Frank's RedHot stays with the store.
insert into fin_item_rules (pattern, category, note) values
 ('honey amber','production','Sauce ingredient (bulk honey)'), ('sugar brown','production','Sauce ingredient'),
 ('ketchup fancy','production','Sauce ingredient (#10 cans)'), ('ketchup pouch','production','Sauce ingredient (pouches)'),
 ('vinegar apple','production','Sauce ingredient'), ('mustard','production','Sauce ingredient')
on conflict (pattern) do nothing;
