-- 32_store_toast_info.sql : store details brought from Toast (address, phone, hours, time zone…) and when
alter table stores add column if not exists phone text;
alter table stores add column if not exists toast_name text;          -- the location's name in Toast
alter table stores add column if not exists timezone text;
alter table stores add column if not exists latitude numeric;
alter table stores add column if not exists longitude numeric;
alter table stores add column if not exists website text;
alter table stores add column if not exists closeout_hour smallint;   -- Toast's business day starts here
alter table stores add column if not exists toast_synced_at timestamptz;
alter table stores add column if not exists toast_sync_error text;
