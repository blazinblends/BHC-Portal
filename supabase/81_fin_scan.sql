-- 81: invoices scanned with the phone camera. Who may scan is set by the master (Finances > Settings > Scan Invoices);
-- the master always can. A scan goes to the same "Invoices to Review" as the e-mailed ones.
create table if not exists fin_scan_users (email text primary key, added_by text not null default me_email(), created_at timestamptz not null default now());
alter table fin_scan_users enable row level security;
drop policy if exists r on fin_scan_users; create policy r on fin_scan_users for select using (is_master() or email = me_email());
drop policy if exists w on fin_scan_users; create policy w on fin_scan_users for all using (is_master()) with check (is_master());
insert into fin_scan_users (email, added_by) values
  ('operations@blazinhotchicken.com', 'blazinblends@blazinhotchicken.com'), ('j.jones@blazinhotchicken.com', 'blazinblends@blazinhotchicken.com'),
  ('dostanabhc@gmail.com', 'blazinblends@blazinhotchicken.com'), ('weverlrj@gmail.com', 'blazinblends@blazinhotchicken.com')
on conflict do nothing;

create or replace function fin_can_scan() returns boolean language sql stable security definer set search_path = public as $$
  select is_master() or exists (select 1 from fin_scan_users s join app_users a on a.email = s.email and a.active where s.email = me_email())
$$;
grant execute on function fin_can_scan() to authenticated;

-- a scan: its pages (files), who took it
alter table fin_invoices add column if not exists files text[], add column if not exists scanned_by text;
-- whoever scanned an invoice sees it (to follow it); Finances users see them all
drop policy if exists mine on fin_invoices; create policy mine on fin_invoices for select using (scanned_by = me_email());

-- the photos go to invoices/scan/<id>/…; the scanner can upload and see their own
drop policy if exists fin_scan_up on storage.objects;
create policy fin_scan_up on storage.objects for insert to authenticated with check (bucket_id = 'invoices' and (storage.foldername(name))[1] = 'scan' and fin_can_scan());
drop policy if exists fin_scan_read on storage.objects;
create policy fin_scan_read on storage.objects for select to authenticated using (bucket_id = 'invoices' and (storage.foldername(name))[1] = 'scan' and owner_id = auth.uid()::text);
