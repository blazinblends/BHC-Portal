-- 52_finances_delivery.sql : delivery-app commission and spice charges in the P&L
-- Toast keeps, per store and day, the sales that came in through DoorDash, Uber Eats and Grubhub
-- (null = not brought yet; the nightly job fills past days a few at a time).
alter table toast_daily add column if not exists third_party_sales numeric;

-- commission the delivery apps keep, as % of their sales; it is taken off the store's sales
alter table fin_settings add column if not exists delivery_fee_pct numeric not null default 30;
