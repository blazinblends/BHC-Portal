-- 73: Fry Planner setting "Breading before the drop" (seconds). The new engine calls each drop this much earlier.
-- 0 = not counted (off). Simulated at Ryan St (Aug 16 – Dec 26 2026, 131 days) with 1 min of breading:
-- orders waiting over 2 min 23.0% -> 20.1%, chicken thrown 14.2% -> 15.7% (about 11 more pieces a day).
alter table fry_settings drop column if exists chicken_breading;
alter table fry_settings add column if not exists chicken_breading_sec numeric not null default 0;
