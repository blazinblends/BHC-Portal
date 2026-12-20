-- 27_fry_kitchen.sql : kitchen setup (fryers and baskets)
alter table fry_settings add column if not exists chicken_fryers numeric not null default 1;
alter table fry_settings add column if not exists chicken_baskets numeric not null default 2;   -- per fryer
alter table fry_settings add column if not exists fries_fryers numeric not null default 1;
alter table fry_settings add column if not exists fries_baskets numeric not null default 2;
update fry_settings set chicken_max = 20 where id = 1 and chicken_max is null;      -- pieces per basket
update fry_settings set fries_per_basket = 12 where id = 1 and fries_per_basket is null;
