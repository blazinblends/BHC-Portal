-- 05_driver.sql : Driver role + "Delivered" status; Chief of Production can no longer close
-- Flow: Submitted (store) → Prepared (chief) → Shipped (chief/admin) → Delivered (driver/admin) → Received (store/admin) → Closed (admin)

alter table app_users add column if not exists is_driver boolean not null default false;
alter table orders add column if not exists delivered_at timestamptz;
alter table orders add column if not exists delivered_by text;   -- driver e-mail
alter table orders add column if not exists delivered_to text;   -- name of the person at the store
alter table orders drop constraint if exists orders_status_check;
alter table orders add constraint orders_status_check
  check (status in ('Submitted','Prepared','Shipped','Delivered','Received','Closed','Cancelled'));

create or replace function is_driver() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_driver or is_admin from app_users where email = me_email() and active), false)
$$;
grant execute on function is_driver() to authenticated;

-- drivers see orders that are on the truck or just delivered
drop policy if exists read_orders on orders;
create policy read_orders on orders for select
  using (can_view_all() or store_code = my_store() or (is_driver() and status in ('Shipped','Delivered')));
drop policy if exists read_lines on order_lines;
create policy read_lines on order_lines for select
  using (exists (select 1 from orders o where o.id = order_id
         and (can_view_all() or o.store_code = my_store() or (is_driver() and o.status in ('Shipped','Delivered')))));

create or replace function set_order_status(p_order text, p_status text, p_received_by text default null)
returns void language plpgsql security definer set search_path = public as $$
declare o orders; ok boolean := false;
begin
  select * into o from orders where id = p_order for update;
  if not found then raise exception 'Order not found.'; end if;
  if o.status = p_status then return; end if;
  if o.status = 'Cancelled' then raise exception 'This order is cancelled. Restore it first.'; end if;

  if p_status in ('Submitted','Prepared','Shipped') and o.status in ('Submitted','Prepared','Shipped') then
    ok := is_production();                                  -- chief of production or admin
  elsif p_status = 'Delivered' and o.status = 'Shipped' then
    ok := is_driver();                                      -- driver or admin
    if ok and coalesce(trim(p_received_by),'') = '' then raise exception 'Type the name of the person who received it.'; end if;
  elsif p_status = 'Shipped' and o.status = 'Delivered' then
    ok := is_admin();                                       -- undo a delivery
  elsif p_status = 'Received' and o.status = 'Delivered' then
    ok := is_admin() or my_store() = o.store_code;          -- store confirms
  elsif p_status = 'Received' and o.status = 'Closed' then
    ok := is_admin();                                       -- reopen
  elsif p_status = 'Closed' then
    ok := is_admin();                                       -- only management closes
  end if;
  if not ok then raise exception 'Not allowed: % → %', o.status, p_status; end if;

  update orders set
    status       = p_status,
    prepared_at  = case when p_status = 'Prepared' then coalesce(prepared_at, now())
                        when p_status = 'Submitted' then null else prepared_at end,
    shipped_at   = case when p_status = 'Shipped' then coalesce(shipped_at, now())
                        when p_status in ('Submitted','Prepared') then null else shipped_at end,
    delivered_at = case when p_status = 'Delivered' then now()
                        when p_status in ('Submitted','Prepared','Shipped') then null else delivered_at end,
    delivered_by = case when p_status = 'Delivered' then me_email()
                        when p_status in ('Submitted','Prepared','Shipped') then null else delivered_by end,
    delivered_to = case when p_status = 'Delivered' then trim(p_received_by)
                        when p_status in ('Submitted','Prepared','Shipped') then null else delivered_to end,
    received_at  = case when p_status = 'Received' then coalesce(received_at, now()) else received_at end,
    received_by  = case when p_status = 'Received' and o.status = 'Delivered'
                        then coalesce(nullif(trim(p_received_by),''), me_email()) else received_by end,
    closed_at    = case when p_status = 'Closed' then now() when p_status = 'Received' then null else closed_at end
  where id = p_order;

  insert into order_events(order_id, by_email, action, detail)
  values (p_order, me_email(), p_status, o.status || ' → ' || p_status ||
          case when p_status = 'Delivered' then ' (received by ' || trim(p_received_by) || ')' else '' end);
end $$;

create or replace function cancel_order(p_order text, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare o orders;
begin
  if not is_admin() then raise exception 'Admin only.'; end if;
  if coalesce(trim(p_reason),'') = '' then raise exception 'Type a cancel reason.'; end if;
  select * into o from orders where id = p_order for update;
  if o.status in ('Delivered','Received','Closed','Cancelled') then raise exception 'A % order cannot be cancelled.', o.status; end if;
  update orders set status='Cancelled', status_before_cancel=o.status, cancelled_at=now(),
         cancelled_by=me_email(), cancel_reason=trim(p_reason) where id = p_order;
  insert into order_events(order_id, by_email, action, detail) values (p_order, me_email(), 'Cancelled', p_reason);
end $$;
