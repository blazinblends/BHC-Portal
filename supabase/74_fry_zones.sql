-- 74: Fry Planner demand zones: a safety buffer for slow, normal and busy hours (new engine).
-- Zones come from each store's own order history (slowest 25% / busiest 25% of open hours). Start: all three at 0.5 = no change.
alter table fry_settings add column if not exists v2_zones boolean not null default false,
  add column if not exists v2_z_slow numeric, add column if not exists v2_z_normal numeric, add column if not exists v2_z_busy numeric;
update fry_settings set v2_zones = true, v2_z_slow = 0.5, v2_z_normal = 0.5, v2_z_busy = 0.5 where id = 1;
