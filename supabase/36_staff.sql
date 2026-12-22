-- 36_staff.sql : employees per store (from Toast), punctuality (Toast schedule vs clock-in),
-- monthly reviews by the manager, and warnings / write-ups that can't be changed or deleted once saved.
-- Who sees: Evaluations admins, evaluators and viewers: every store; a store manager: their store.
-- Who writes reviews and write-ups: admins and evaluators (any store), a store manager (their store).
-- Only name, job, store and status are kept from Toast: no wages, phone, e-mail or other personal data.

create or replace function staff_can_see(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select eval_can_read_all() or coalesce(eval_my_store() = p_store, false)
$$;
create or replace function staff_can_write(p_store text) returns boolean
language sql stable security definer set search_path = public as $$
  select eval_can_score() or (eval_role() is null and coalesce(eval_my_store() = p_store, false))
$$;
grant execute on function staff_can_see(text), staff_can_write(text) to authenticated;

create table if not exists employees (
  store_code   text not null references stores(code),
  guid         text not null,              -- Toast employee
  first_name   text,
  last_name    text,
  chosen_name  text,
  jobs         text[] not null default '{}',
  active       boolean not null default true,
  synced_at    timestamptz not null default now(),
  primary key (store_code, guid)
);
alter table employees enable row level security;
drop policy if exists r on employees;
create policy r on employees for select using (staff_can_see(store_code));

-- one row per scheduled shift (or clock-in without a shift): scheduled vs actual
create table if not exists employee_attendance (
  store_code     text not null references stores(code),
  ref            text not null,            -- Toast shift guid, or time entry guid when there was no shift
  employee_guid  text not null,
  business_date  date not null,
  scheduled_in   timestamptz,
  scheduled_out  timestamptz,
  clock_in       timestamptz,
  clock_out      timestamptz,
  late_min       int,                      -- clock-in minus scheduled start (negative = early)
  status         text not null check (status in ('on_time','late','no_show','unscheduled')),
  primary key (store_code, ref)
);
create index if not exists employee_attendance_emp on employee_attendance(store_code, employee_guid, business_date);
create index if not exists employee_attendance_day on employee_attendance(store_code, business_date);
alter table employee_attendance enable row level security;
drop policy if exists r on employee_attendance;
create policy r on employee_attendance for select using (staff_can_see(store_code));
alter table stores add column if not exists staff_synced_at timestamptz;

-- monthly review: a few aspects from 1 to 5 and a comment; one per employee and month (its author can correct it)
create table if not exists employee_reviews (
  id             bigserial primary key,
  store_code     text not null references stores(code),
  employee_guid  text not null,
  month          date not null,            -- first day of the month reviewed
  scores         jsonb not null,           -- { "Attitude": 4, … }
  comment        text,
  by_email       text not null default me_email(),
  by_name        text,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (store_code, employee_guid, month)
);
alter table employee_reviews enable row level security;
drop policy if exists r on employee_reviews;
create policy r on employee_reviews for select using (staff_can_see(store_code));
drop policy if exists i on employee_reviews;
create policy i on employee_reviews for insert with check (staff_can_write(store_code) and by_email = me_email());
drop policy if exists u on employee_reviews;
create policy u on employee_reviews for update using (staff_can_write(store_code) and (by_email = me_email() or eval_is_admin()));

-- the aspects of the monthly review (admins change them)
create table if not exists staff_review_aspects (
  id serial primary key, name text not null, sort int not null default 0, active boolean not null default true
);
alter table staff_review_aspects enable row level security;
drop policy if exists r on staff_review_aspects;
create policy r on staff_review_aspects for select using (auth.uid() is not null);
drop policy if exists w on staff_review_aspects;
create policy w on staff_review_aspects for all using (eval_is_admin()) with check (eval_is_admin());
insert into staff_review_aspects(name, sort)
select * from (values ('Attitude', 1), ('Teamwork', 2), ('Cleanliness', 3), ('Follows procedures', 4), ('Speed', 5)) v(n, s)
where not exists (select 1 from staff_review_aspects);

-- warnings and write-ups: saved once, never changed or deleted; notes can be added
create table if not exists employee_writeups (
  id             bigserial primary key,
  store_code     text not null references stores(code),
  employee_guid  text not null,
  employee_name  text,                     -- as it was when written
  incident_date  date not null,
  level          text not null check (level in ('verbal','written','final','suspension')),
  reason         text not null check (reason in ('tardiness','attendance','conduct','food_safety','cash','policy','other')),
  description    text not null,
  witness        text,
  photos         jsonb not null default '[]'::jsonb,
  by_email       text not null default me_email(),
  by_name        text,
  created_at     timestamptz not null default now()
);
create index if not exists employee_writeups_emp on employee_writeups(store_code, employee_guid);
alter table employee_writeups enable row level security;
drop policy if exists r on employee_writeups;
create policy r on employee_writeups for select using (staff_can_see(store_code));
drop policy if exists i on employee_writeups;
create policy i on employee_writeups for insert with check (staff_can_write(store_code) and by_email = me_email() and length(trim(description)) > 0);
-- no update or delete policy: a saved write-up stays as it is

create table if not exists employee_writeup_notes (
  id          bigserial primary key,
  writeup_id  bigint not null references employee_writeups(id),
  note        text not null,
  by_email    text not null default me_email(),
  by_name     text,
  created_at  timestamptz not null default now()
);
alter table employee_writeup_notes enable row level security;
drop policy if exists r on employee_writeup_notes;
create policy r on employee_writeup_notes for select using (exists (select 1 from employee_writeups w where w.id = writeup_id and staff_can_see(w.store_code)));
drop policy if exists i on employee_writeup_notes;
create policy i on employee_writeup_notes for insert with check (by_email = me_email() and length(trim(note)) > 0
  and exists (select 1 from employee_writeups w where w.id = writeup_id and staff_can_write(w.store_code)));

-- signed write-up photos: private bucket, <store>/<file>.jpg; nobody deletes them from the portal
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('staff-docs', 'staff-docs', false, 5242880, array['image/jpeg','image/png','image/webp'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists staff_docs_read on storage.objects;
create policy staff_docs_read on storage.objects for select to authenticated using (bucket_id = 'staff-docs' and public.staff_can_see(split_part(objects.name, '/', 1)));
drop policy if exists staff_docs_add on storage.objects;
create policy staff_docs_add on storage.objects for insert to authenticated with check (bucket_id = 'staff-docs' and public.staff_can_write(split_part(objects.name, '/', 1)));

-- which synced days already have punctuality (older days are brought by the nightly job)
alter table toast_daily add column if not exists staff_synced boolean not null default false;
