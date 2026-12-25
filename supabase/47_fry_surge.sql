-- New fry engine: surge adjustment (raise the forecast when orders run far above it). On at Ryan St from Dec 25 2026.
alter table fry_settings add column if not exists v2_surge boolean not null default true;
alter table fry_settings add column if not exists v2_surge_win numeric;
alter table fry_settings add column if not exists v2_surge_trig numeric;
alter table fry_settings add column if not exists v2_surge_str numeric;
alter table fry_settings add column if not exists v2_surge_cap numeric;
alter table fry_settings add column if not exists v2_surge_ahead numeric;
alter table fry_settings add column if not exists v2_surge_stay numeric;
update fry_settings set v2_surge = true, v2_surge_win = 60, v2_surge_trig = 2.5, v2_surge_str = 50, v2_surge_cap = 3, v2_surge_ahead = 40, v2_surge_stay = 30 where id = 1;
select 'ok47' r;
