-- 78: invoices that arrive by e-mail. The portal reads the invoice mailboxes (Settings > Invoice Inboxes, Gmail,
-- read only), takes every e-mail with an attachment that talks about an invoice or comes from a known vendor, reads
-- the PDF and leaves it in "Invoices to Review". Nothing becomes an expense until someone approves it.

-- vendors: the suppliers we buy from. senders = e-mail addresses or @domains their invoices come from
create table if not exists fin_vendors (
  id          bigserial primary key,
  name        text not null unique,
  aliases     text[] not null default '{}',
  senders     text[] not null default '{}',
  category    text,
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);
alter table fin_vendors enable row level security;
drop policy if exists fin_read on fin_vendors;  create policy fin_read on fin_vendors for select using (fin_can_read());
drop policy if exists fin_write on fin_vendors; create policy fin_write on fin_vendors for all using (fin_can_edit()) with check (fin_can_edit());
insert into fin_vendors (name, aliases, category) values
  ('PFG', '{Performance Foodservice,Performance Food Group}', 'food'),
  ('US Foods', '{USFoods}', 'food'),
  ('WebstaurantStore', '{Webstaurant}', null),
  ('Coca-Cola United', '{myCoke,Coca-Cola}', 'beverage'),
  ('Atmos Energy', '{Atmos}', 'utilities'),
  ('Slemco', '{SLEMCO}', 'utilities'),
  ('Spectrum Business', '{Spectrum,Charter}', 'utilities')
on conflict (name) do nothing;
-- every other vendor already in the expenses
insert into fin_vendors (name) select distinct vendor from fin_expenses where vendor not ilike 'Production (%' on conflict (name) do nothing;

-- senders that are not vendors (ads, notices): never read again
create table if not exists fin_ignored_senders (
  sender      text primary key,
  by_email    text not null default me_email(),
  created_at  timestamptz not null default now()
);
alter table fin_ignored_senders enable row level security;
drop policy if exists fin_read on fin_ignored_senders;  create policy fin_read on fin_ignored_senders for select using (fin_can_read());
drop policy if exists fin_write on fin_ignored_senders; create policy fin_write on fin_ignored_senders for all using (fin_can_edit()) with check (fin_can_edit());

-- the mailboxes that receive invoices (master sets them in Finances > Settings)
create table if not exists fin_inboxes (
  id            bigserial primary key,
  email         text not null unique,
  active        boolean not null default true,
  connected     boolean not null default false,
  since         date not null default ((now() at time zone 'America/Chicago')::date - 30),
  last_checked  timestamptz,
  last_found    int,
  last_error    text,
  added_by      text not null default me_email(),
  created_at    timestamptz not null default now()
);
alter table fin_inboxes enable row level security;
drop policy if exists m on fin_inboxes; create policy m on fin_inboxes for all using (is_master()) with check (is_master());
-- Google's sign-in keys for each mailbox: only the edge function reads them (no policy = nobody else)
create table if not exists fin_inbox_tokens (inbox_id bigint primary key references fin_inboxes(id) on delete cascade, refresh_token text not null, updated_at timestamptz not null default now());
alter table fin_inbox_tokens enable row level security;
create table if not exists fin_oauth_states (nonce text primary key, by_email text not null, created_at timestamptz not null default now());
alter table fin_oauth_states enable row level security;

-- one row per invoice file found in the mail
create table if not exists fin_invoices (
  id            bigserial primary key,
  inbox_id      bigint references fin_inboxes(id) on delete set null,
  msg_id        text not null,
  att_name      text not null,
  file_path     text,
  mime          text,
  from_email    text,
  from_name     text,
  subject       text,
  received_at   timestamptz,
  status        text not null default 'review' check (status in ('review', 'approved', 'discarded', 'ignored')),
  kind          text not null default 'invoice' check (kind in ('invoice', 'estimate', 'receipt', 'statement', 'credit', 'other')),
  vendor_id     bigint references fin_vendors(id) on delete set null,
  vendor_guess  text,
  invoice_no    text,
  invoice_date  date,
  due_date      date,
  total         numeric(12,2),
  store_code    text,
  category      text,
  lines         jsonb,
  summary       text,
  read_error    text,
  duplicate_of  bigint,
  expense_id    bigint references fin_expenses(id) on delete set null,
  decided_by    text,
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  unique (msg_id, att_name)
);
create index if not exists fin_invoices_status on fin_invoices(status);
alter table fin_invoices enable row level security;
drop policy if exists fin_read on fin_invoices;  create policy fin_read on fin_invoices for select using (fin_can_read());
drop policy if exists fin_write on fin_invoices; create policy fin_write on fin_invoices for update using (fin_can_edit()) with check (fin_can_edit());

-- the invoice files (private; read by Finances users through short-lived links)
insert into storage.buckets (id, name, public) values ('invoices', 'invoices', false) on conflict (id) do nothing;
drop policy if exists fin_invoices_read on storage.objects;
create policy fin_invoices_read on storage.objects for select using (bucket_id = 'invoices' and fin_can_read());

-- Approve: the invoice becomes an expense (with its products, when the invoice lists them). The vendor and its
-- sender are registered if they were new.
create or replace function fin_invoice_approve(p_id bigint, p_vendor text, p_store text, p_corporate boolean, p_category text,
  p_amount numeric, p_invoice_no text, p_date date, p_note text) returns bigint
language plpgsql security definer set search_path = public as $$
declare v fin_invoices; eid bigint; vid bigint; vname text := trim(p_vendor); inv text := nullif(trim(coalesce(p_invoice_no, '')), '');
begin
  if not fin_can_edit() then raise exception 'Not allowed'; end if;
  select * into v from fin_invoices where id = p_id for update;
  if v.id is null or v.status <> 'review' then raise exception 'This invoice was already handled.'; end if;
  if vname is null or vname = '' then raise exception 'Choose the vendor.'; end if;
  insert into fin_vendors (name, category) values (vname, p_category) on conflict (name) do nothing;
  select id into vid from fin_vendors where name = vname;
  if v.from_email is not null and v.scanned_by is null then   -- a scan's sender is the person who scanned it
    update fin_vendors set senders = array_append(senders, lower(v.from_email)) where id = vid and not (lower(v.from_email) = any(senders));
  end if;
  insert into fin_expenses (store_code, corporate, spent_on, vendor, category, amount, invoice_no, source, note, by_email)
  values (case when p_corporate then null else nullif(p_store, '') end, coalesce(p_corporate, false), p_date, vname, p_category, p_amount, inv, 'email', nullif(trim(coalesce(p_note, '')), ''), me_email())
  returning id into eid;
  if inv is not null and jsonb_typeof(v.lines) = 'array' and jsonb_array_length(v.lines) > 0
     and not exists (select 1 from fin_expense_items where vendor = vname and invoice_no = inv) then
    insert into fin_expense_items (vendor, invoice_no, item, pack, qty, unit_price, amount)
    select vname, inv, coalesce(l->>'item', '?'), nullif(l->>'pack', ''), (l->>'qty')::numeric, (l->>'unit_price')::numeric, (l->>'amount')::numeric
    from jsonb_array_elements(v.lines) l where coalesce(l->>'item', '') <> '';
  end if;
  update fin_invoices set status = 'approved', expense_id = eid, vendor_id = vid, decided_by = me_email(), decided_at = now() where id = p_id;
  return eid;
end $$;
grant execute on function fin_invoice_approve(bigint, text, text, boolean, text, numeric, text, date, text) to authenticated;

-- the mailboxes are read every 15 minutes
insert into cron_keys(name) values ('invoices') on conflict do nothing;
select cron.unschedule('fin-invoices') where exists (select 1 from cron.job where jobname = 'fin-invoices');
select cron.schedule('fin-invoices', '*/15 * * * *', $job$
  select net.http_post(
    url := 'https://exomhvocdvamrstfjxtd.supabase.co/functions/v1/invoice-inbox',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-key', (select key from public.cron_keys where name = 'invoices')),
    body := '{"action":"check"}'::jsonb,
    timeout_milliseconds := 150000)
$job$);

-- caught_up: the first read (from `since`) is done; later reads look back 3 days. dup_expense_id: same vendor and invoice # already in the expenses
alter table fin_inboxes add column if not exists caught_up boolean not null default false;
alter table fin_invoices add column if not exists dup_expense_id bigint;

-- who gets a phone notification when new invoices arrive: the master and Finances admins
create or replace function fin_invoice_recipients() returns setof text
language sql stable security definer set search_path = public as $$
  select a.email from app_users a where a.active and (a.is_ws_admin
    or exists (select 1 from fin_roles r join user_modules m on m.email = r.email and m.module_key = 'finances' where r.email = a.email and r.role = 'admin'))
$$;
revoke execute on function fin_invoice_recipients() from public, anon, authenticated;
