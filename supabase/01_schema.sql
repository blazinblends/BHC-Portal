-- =====================================================================
-- BHC Portal — Spices & Sauces ordering (Production & Logistics)
-- 01_schema.sql : tables, security (RLS) and business rules (RPCs)
-- Run once in Supabase → SQL Editor. Safe to re-run (drops & recreates functions/policies).
-- =====================================================================

-- ---------- TABLES ----------
create table if not exists stores (
  code        text primary key,               -- BHC001 …
  name        text not null,
  active      boolean not null default true,
  sort        int not null default 0
);

create table if not exists products (
  id            serial primary key,
  name          text not null unique,          -- e.g. 'Mild Spice'
  unit          text not null check (unit in ('Bag','Bucket')),
  category      text not null check (category in ('Seasoning','Sauce')),
  sort          int not null default 0,
  active        boolean not null default true,
  westlake_par  int not null default 0        -- backup stock PAR at Westlake
);

create table if not exists store_pars (
  store_code  text references stores(code) on update cascade on delete cascade,
  product_id  int  references products(id) on delete cascade,
  par         int  not null default 0,
  primary key (store_code, product_id)
);

-- Who may sign in, and what they can do
create table if not exists app_users (
  email          text primary key,            -- always lower-case
  name           text,
  store_code     text references stores(code) on update cascade,  -- store they order for (optional)
  is_production  boolean not null default false,
  is_admin       boolean not null default false,
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);

create table if not exists orders (
  id                    text primary key,     -- BHC002-20261101-172958
  store_code            text not null references stores(code) on update cascade,
  placed_at             timestamptz not null default now(),
  placed_by             text,                 -- name typed by the manager
  placed_by_email       text,
  status                text not null default 'Submitted'
                        check (status in ('Submitted','Prepared','Shipped','Received','Closed','Cancelled')),
  prepared_at           timestamptz,
  shipped_at            timestamptz,
  received_at           timestamptz,
  received_by           text,
  closed_at             timestamptz,
  cancelled_at          timestamptz,
  cancelled_by          text,
  cancel_reason         text,
  status_before_cancel  text,
  notes                 text,
  source                text not null default 'portal'   -- 'portal' or 'sheets-import'
);
create index if not exists orders_store_idx  on orders(store_code);
create index if not exists orders_status_idx on orders(status);

create table if not exists order_lines (
  order_id     text references orders(id) on delete cascade,
  product_id   int  references products(id),
  par          int  not null default 0,
  on_hand      numeric not null default 0,
  suggested    int  not null default 0,
  actual_qty   int  not null default 0,     -- what the store asked for
  final_qty    int  not null default 0,     -- after admin edits
  admin_edit_was int,                       -- previous qty if edited
  primary key (order_id, product_id)
);

create table if not exists westlake_stock (
  product_id  int primary key references products(id) on delete cascade,
  on_hand     int not null default 0,
  counted_at  timestamptz,
  counted_by  text
);

create table if not exists order_events (     -- audit trail of every change
  id          bigserial primary key,
  order_id    text references orders(id) on delete cascade,
  at          timestamptz not null default now(),
  by_email    text,
  action      text not null,
  detail      text
);

-- ---------- HELPERS (who is calling?) ----------
create or replace function me_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email','')) $$;

create or replace function me() returns app_users
language sql stable security definer set search_path = public as $$
  select * from app_users where email = me_email() and active limit 1
$$;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin from app_users where email = me_email() and active), false)
$$;

create or replace function is_production() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_production or is_admin from app_users where email = me_email() and active), false)
$$;

create or replace function my_store() returns text
language sql stable security definer set search_path = public as $$
  select store_code from app_users where email = me_email() and active
$$;

create or replace function is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from app_users where email = me_email() and active)
$$;

-- Only e-mails listed in app_users may create an account
create or replace function public.check_signup_allowed() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.app_users where email = lower(new.email) and active) then
    raise exception 'This e-mail is not authorized for the BHC Portal. Ask management to add it.';
  end if;
  return new;
end $$;
drop trigger if exists bhc_signup_allowed on auth.users;
create trigger bhc_signup_allowed before insert on auth.users
  for each row execute function public.check_signup_allowed();

-- ---------- ROW LEVEL SECURITY ----------
alter table stores         enable row level security;
alter table products       enable row level security;
alter table store_pars     enable row level security;
alter table app_users      enable row level security;
alter table orders         enable row level security;
alter table order_lines    enable row level security;
alter table westlake_stock enable row level security;
alter table order_events   enable row level security;

do $$ declare r record; begin
  for r in select policyname, tablename from pg_policies where schemaname='public'
    and tablename in ('stores','products','store_pars','app_users','orders','order_lines','westlake_stock','order_events')
  loop execute format('drop policy %I on %I', r.policyname, r.tablename); end loop;
end $$;

-- reference data: every member reads, admin writes
create policy read_stores     on stores     for select using (is_member());
create policy admin_stores    on stores     for all    using (is_admin()) with check (is_admin());
create policy read_products   on products   for select using (is_member());
create policy admin_products  on products   for all    using (is_admin()) with check (is_admin());
create policy read_pars       on store_pars for select using (is_member());
create policy admin_pars      on store_pars for all    using (is_admin()) with check (is_admin());

-- users: see yourself; admin sees and manages all
create policy read_self   on app_users for select using (email = me_email() or is_admin());
create policy admin_users on app_users for all    using (is_admin()) with check (is_admin());

-- orders: production/admin see all; a store sees its own. Changes only through the functions below.
create policy read_orders on orders for select
  using (is_production() or store_code = my_store());
create policy read_lines on order_lines for select
  using (exists (select 1 from orders o where o.id = order_id and (is_production() or o.store_code = my_store())));
create policy read_events on order_events for select
  using (exists (select 1 from orders o where o.id = order_id and (is_production() or o.store_code = my_store())));

-- Westlake stock: production/admin
create policy read_stock  on westlake_stock for select using (is_production());
create policy write_stock on westlake_stock for all using (is_production()) with check (is_production());

-- ---------- BUSINESS RULES ----------
-- Place an order. p_lines = [{"product_id":1,"on_hand":2,"qty":3}, …]
create or replace function place_order(p_store text, p_placed_by text, p_lines jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_id text; v_total int := 0; l jsonb; v_par int; v_oh numeric; v_qty int;
begin
  if not (is_admin() or my_store() = p_store) then
    raise exception 'You can only place orders for your own store.';
  end if;
  if coalesce(trim(p_placed_by),'') = '' then raise exception 'Please type your name.'; end if;

  select sum(greatest(0, coalesce((x->>'qty')::int,0))) into v_total from jsonb_array_elements(p_lines) x;
  if coalesce(v_total,0) = 0 then raise exception 'The order is empty.'; end if;

  v_id := p_store || '-' || to_char(now() at time zone 'America/Chicago','YYYYMMDD-HH24MISS');
  while exists (select 1 from orders where id = v_id) loop
    v_id := v_id || 'x';
  end loop;

  insert into orders(id, store_code, placed_by, placed_by_email)
  values (v_id, p_store, trim(p_placed_by), me_email());

  for l in select * from jsonb_array_elements(p_lines) loop
    select par into v_par from store_pars where store_code = p_store and product_id = (l->>'product_id')::int;
    v_par := coalesce(v_par, 0);
    v_oh  := coalesce((l->>'on_hand')::numeric, 0);
    v_qty := greatest(0, coalesce((l->>'qty')::int, 0));
    insert into order_lines(order_id, product_id, par, on_hand, suggested, actual_qty, final_qty)
    values (v_id, (l->>'product_id')::int, v_par, v_oh, greatest(0, ceil(v_par - v_oh))::int, v_qty, v_qty);
  end loop;

  insert into order_events(order_id, by_email, action, detail) values (v_id, me_email(), 'Submitted', v_total || ' units');
  return v_id;
end $$;

-- Change status. Rules:
--  Production/admin: Submitted ⇄ Prepared ⇄ Shipped (can step back until the store receives it)
--  Store (or admin): Shipped → Received
--  Production/admin: Received → Closed, Closed → Received (reopen)
--  Admin only: Closed from any open status, even if not received
create or replace function set_order_status(p_order text, p_status text, p_received_by text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o orders; ok boolean := false;
begin
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status = p_status then return; end if;
  if o.status = 'Cancelled' then raise exception 'This order is cancelled. Restore it first.'; end if;

  if p_status in ('Submitted','Prepared','Shipped') and o.status in ('Submitted','Prepared','Shipped') then
    ok := is_production();
  elsif p_status = 'Received' and o.status = 'Shipped' then
    ok := is_admin() or my_store() = o.store_code;
  elsif p_status = 'Closed' and o.status = 'Received' then
    ok := is_production();
  elsif p_status = 'Received' and o.status = 'Closed' then
    ok := is_production();
  elsif p_status = 'Closed' then
    ok := is_admin();
  end if;
  if not ok then raise exception 'Not allowed: % → %', o.status, p_status; end if;

  update orders set
    status      = p_status,
    prepared_at = case when p_status = 'Prepared' then coalesce(prepared_at, now())
                       when p_status = 'Submitted' then null else prepared_at end,
    shipped_at  = case when p_status = 'Shipped' then coalesce(shipped_at, now())
                       when p_status in ('Submitted','Prepared') then null else shipped_at end,
    received_at = case when p_status = 'Received' then coalesce(received_at, now()) else received_at end,
    received_by = case when p_status = 'Received' then coalesce(nullif(trim(p_received_by),''), received_by, me_email()) else received_by end,
    closed_at   = case when p_status = 'Closed' then now() when p_status = 'Received' then null else closed_at end
  where id = p_order;

  insert into order_events(order_id, by_email, action, detail)
  values (p_order, me_email(), p_status, o.status || ' → ' || p_status);
end $$;

create or replace function cancel_order(p_order text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not is_admin() then raise exception 'Admin only.'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'Type a cancel reason.'; end if;
  select * into o from orders where id = p_order for update;
  if o.status in ('Received','Closed','Cancelled') then raise exception 'A % order cannot be cancelled.', o.status; end if;
  update orders set status='Cancelled', status_before_cancel=o.status, cancelled_at=now(),
         cancelled_by=me_email(), cancel_reason=trim(p_reason) where id = p_order;
  insert into order_events(order_id, by_email, action, detail) values (p_order, me_email(), 'Cancelled', p_reason);
end $$;

create or replace function restore_order(p_order text)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not is_admin() then raise exception 'Admin only.'; end if;
  select * into o from orders where id = p_order for update;
  if o.status <> 'Cancelled' then return; end if;
  update orders set status=coalesce(status_before_cancel,'Submitted'), cancelled_at=null, cancelled_by=null,
         cancel_reason=null, status_before_cancel=null where id = p_order;
  insert into order_events(order_id, by_email, action) values (p_order, me_email(), 'Restored');
end $$;

-- Admin edits quantities of a Submitted/Prepared order. p_lines = [{"product_id":1,"qty":2}, …]
create or replace function edit_order(p_order text, p_lines jsonb, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o orders; l jsonb; v_old int; v_new int; v_name text; v_log text := '';
begin
  if not is_admin() then raise exception 'Admin only.'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'Type an edit reason.'; end if;
  select * into o from orders where id = p_order for update;
  if o.status not in ('Submitted','Prepared') then raise exception 'Only Submitted or Prepared orders can be edited.'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    v_new := greatest(0, (l->>'qty')::int);
    select final_qty into v_old from order_lines where order_id = p_order and product_id = (l->>'product_id')::int;
    select name into v_name from products where id = (l->>'product_id')::int;
    if v_old is null then
      if v_new > 0 then
        insert into order_lines(order_id, product_id, final_qty, admin_edit_was) values (p_order, (l->>'product_id')::int, v_new, 0);
        v_log := v_log || v_name || ' 0→' || v_new || '; ';
      end if;
    elsif v_old <> v_new then
      update order_lines set admin_edit_was = coalesce(admin_edit_was, v_old), final_qty = v_new
       where order_id = p_order and product_id = (l->>'product_id')::int;
      v_log := v_log || v_name || ' ' || v_old || '→' || v_new || '; ';
    end if;
  end loop;
  if v_log = '' then return; end if;
  update orders set notes = trim(coalesce(notes || E'\n','') ||
         to_char(now() at time zone 'America/Chicago','MM/DD HH12:MI AM') || ' edited: ' || v_log || '(' || trim(p_reason) || ')')
   where id = p_order;
  insert into order_events(order_id, by_email, action, detail) values (p_order, me_email(), 'Edited', v_log || p_reason);
end $$;

-- Save a Westlake count. p_counts = [{"product_id":1,"on_hand":14}, …]
create or replace function save_westlake_count(p_counts jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare l jsonb;
begin
  if not is_production() then raise exception 'Production or admin only.'; end if;
  for l in select * from jsonb_array_elements(p_counts) loop
    insert into westlake_stock(product_id, on_hand, counted_at, counted_by)
    values ((l->>'product_id')::int, greatest(0,(l->>'on_hand')::int), now(), me_email())
    on conflict (product_id) do update set on_hand = excluded.on_hand, counted_at = now(), counted_by = me_email();
  end loop;
end $$;

-- ---------- VIEWS ----------
-- Production list: open = Submitted orders only; produce = PAR − (on hand − open), rounded UP to an even number
create or replace view production_list with (security_invoker = true) as
select p.id as product_id, p.name, p.unit, p.category, p.sort,
       p.westlake_par as par,
       coalesce(w.on_hand, 0) as on_hand,
       w.counted_at,
       coalesce(sum(l.final_qty) filter (where o.status = 'Submitted'), 0)::int as open_orders,
       (coalesce(w.on_hand,0) - coalesce(sum(l.final_qty) filter (where o.status = 'Submitted'),0))::int as left_after_orders,
       (ceil(greatest(0, p.westlake_par - (coalesce(w.on_hand,0) - coalesce(sum(l.final_qty) filter (where o.status = 'Submitted'),0))) / 2.0) * 2)::int as produce
from products p
left join westlake_stock w on w.product_id = p.id
left join order_lines l on l.product_id = p.id
left join orders o on o.id = l.order_id
where p.active
group by p.id, w.on_hand, w.counted_at
order by p.sort;

grant execute on function place_order(text,text,jsonb), set_order_status(text,text,text), cancel_order(text,text),
  restore_order(text), edit_order(text,jsonb,text), save_westlake_count(jsonb), me(), is_admin(), is_production(),
  my_store(), is_member(), me_email() to authenticated;
grant select on production_list to authenticated;
