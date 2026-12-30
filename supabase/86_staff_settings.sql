-- Employee evaluation settings: punctuality grace, aspect weights, score levels, write-up types and reasons
create table if not exists staff_settings (
  id int primary key default 1 check (id = 1),
  grace_min int not null default 5,
  levels jsonb not null default '[{"from":4.5,"label":"Excellent"},{"from":3.5,"label":"Good"},{"from":2.5,"label":"Needs improvement"},{"from":0,"label":"At risk"}]'::jsonb,
  wu_types jsonb not null default '[{"key":"coaching","label":"Coaching (documented talk)","active":true},{"key":"verbal","label":"Verbal warning","active":true},{"key":"written","label":"Written warning","active":true},{"key":"final","label":"Final warning","active":true},{"key":"suspension","label":"Suspension","active":true},{"key":"termination","label":"Termination","active":true}]'::jsonb,
  wu_reasons jsonb not null default '[{"key":"tardiness","label":"Tardiness","active":true},{"key":"attendance","label":"Attendance / no-show","active":true},{"key":"conduct","label":"Conduct","active":true},{"key":"food_safety","label":"Food safety","active":true},{"key":"cash","label":"Cash handling","active":true},{"key":"policy","label":"Policy (phone, uniform…)","active":true},{"key":"other","label":"Other","active":true}]'::jsonb,
  updated_at timestamptz not null default now()
);
insert into staff_settings(id) values (1) on conflict do nothing;
alter table staff_settings enable row level security;
drop policy if exists r on staff_settings;
create policy r on staff_settings for select using (auth.uid() is not null);
drop policy if exists w on staff_settings;
create policy w on staff_settings for update using (eval_is_admin()) with check (eval_is_admin());

alter table staff_review_aspects add column if not exists weight numeric not null default 20;

alter table employee_writeups drop constraint if exists employee_writeups_level_check;
alter table employee_writeups drop constraint if exists employee_writeups_reason_check;
alter table employee_writeups add constraint employee_writeups_level_check check (length(trim(level)) > 0);
alter table employee_writeups add constraint employee_writeups_reason_check check (length(trim(reason)) > 0);

select 'ok '||(select grace_min||' '||jsonb_array_length(wu_types)||' '||jsonb_array_length(wu_reasons) from staff_settings)||' w '||(select string_agg(name||'='||weight, ',' order by sort) from staff_review_aspects);
