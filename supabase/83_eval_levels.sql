-- 83: the levels of the scorecard's total score (Critical · At risk · Acceptable · Excellent), set in Evaluations > Settings.
-- Only the label and color of a total change; the score itself does not.
create table if not exists eval_settings (
  id          int primary key default 1 check (id = 1),
  levels      jsonb not null default '[{"from":90,"label":"Excellent"},{"from":75,"label":"Acceptable"},{"from":60,"label":"At risk"},{"from":0,"label":"Critical"}]',
  updated_by  text,
  updated_at  timestamptz not null default now()
);
insert into eval_settings (id) values (1) on conflict do nothing;
alter table eval_settings enable row level security;
drop policy if exists r on eval_settings; create policy r on eval_settings for select using (auth.role() = 'authenticated');
drop policy if exists w on eval_settings; create policy w on eval_settings for update using (is_master() or coalesce(eval_is_admin(), false)) with check (is_master() or coalesce(eval_is_admin(), false));
