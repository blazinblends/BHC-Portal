-- 25_fry_batches.sql : Fry Station batches A/B
-- 'ready' = the cook confirms the batch went from the fryer to the warmer (ref = the drop's id)
alter table fry_events add column if not exists ref bigint;
alter table fry_events drop constraint if exists fry_events_type_check;
alter table fry_events add constraint fry_events_type_check check (type in ('drop','ready','waste','count'));
-- replace the oldest batch once this % of it is sold
alter table fry_settings add column if not exists chicken_trigger numeric not null default 50;
alter table fry_settings add column if not exists fries_trigger numeric not null default 50;
