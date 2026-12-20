-- 28_fry_replace.sql : replace the oldest batch this many minutes before it expires (empty = cook + carry time)
alter table fry_settings add column if not exists chicken_before numeric;
