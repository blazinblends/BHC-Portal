-- 30_fry_tuning.sql : every rule of the Fry Planner editable in Settings
alter table fry_settings add column if not exists chicken_skip_small boolean not null default true;  -- below the smallest drop: skip (or round up)
alter table fry_settings add column if not exists drop_gap numeric;                 -- min minutes between drops (empty = a quarter of the hold time, at least 3)
alter table fry_settings add column if not exists confirm_grace numeric not null default 2;   -- Cooked not tapped: counted in the warmer after this many min
-- live adjustment (today vs the forecast)
alter table fry_settings add column if not exists live_window numeric not null default 60;    -- minutes of sales it looks back at
alter table fry_settings add column if not exists live_warmup numeric not null default 20;    -- minutes after opening before it adjusts
alter table fry_settings add column if not exists live_up numeric not null default 60;        -- % of the difference applied when selling above
alter table fry_settings add column if not exists live_down numeric not null default 60;      -- % of the difference applied when selling below
alter table fry_settings add column if not exists live_floor numeric not null default 60;     -- lowest: % of the forecast
alter table fry_settings add column if not exists live_cap numeric not null default 160;      -- highest: % of the forecast
alter table fry_settings add column if not exists live_min_expected numeric not null default 6; -- expected pieces in the window before it adjusts at all
-- forecast weights
alter table fry_settings add column if not exists fc_w1 numeric not null default 4;   -- last week
alter table fry_settings add column if not exists fc_w2 numeric not null default 3;
alter table fry_settings add column if not exists fc_w3 numeric not null default 2;
alter table fry_settings add column if not exists fc_w4 numeric not null default 1;   -- 4 weeks ago
alter table fry_settings add column if not exists fc_ly numeric not null default 20;  -- % weight of the same day last year (trend-adjusted)
update fry_settings set chicken_min = 3 where id = 1;
