-- New chicken engine (v2): settings. Starts in shadow mode: the station keeps following the current engine.
alter table fry_settings
  add column if not exists v2_mode text not null default 'shadow' check (v2_mode in ('off','shadow','live')),
  add column if not exists v2_z numeric default 1.5,
  add column if not exists v2_cover numeric default 5,
  add column if not exists v2_gap numeric default 4,
  add column if not exists v2_slots numeric default 2,
  add column if not exists v2_weeks numeric default 8,
  add column if not exists v2_halflife numeric default 3,
  add column if not exists v2_big numeric default 4,
  add column if not exists v2_big_pct numeric default 20,
  add column if not exists v2_smooth numeric default 45,
  add column if not exists v2_phi numeric default 4.9;
