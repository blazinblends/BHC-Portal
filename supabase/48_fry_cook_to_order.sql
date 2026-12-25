-- New fry engine: cook to order in the slowest hours (0 = off).
alter table fry_settings add column if not exists v2_cto_below numeric not null default 0;
select 'ok48' r;
