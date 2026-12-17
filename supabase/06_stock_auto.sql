-- 06_stock_auto.sql : production stock moves automatically with orders; manual counts still override.
-- An order "takes" stock once it leaves Submitted (Prepared, Shipped, Delivered, Received, Closed).
-- Going back to Submitted, or cancelling, puts it back. Admin edits on a Prepared order move the difference.

create table if not exists stock_moves (
  id          bigserial primary key,
  product_id  int references products(id) on delete cascade,
  delta       int not null,                 -- + into stock, − out of stock
  reason      text not null,                -- 'order', 'order undo', 'cancel', 'edit', 'count'
  order_id    text,
  at          timestamptz not null default now(),
  by_email    text
);
alter table stock_moves enable row level security;
drop policy if exists read_moves on stock_moves;
create policy read_moves on stock_moves for select using (can_view_all());

-- allow negative stock so a shortage is visible
alter table westlake_stock drop constraint if exists westlake_stock_on_hand_check;

create or replace function stock_taken(s text) returns boolean language sql immutable as $$
  select s is not null and s not in ('Submitted','Cancelled')
$$;

-- move stock for every line of an order: sign = -1 takes out, +1 puts back
create or replace function move_order_stock(p_order text, p_sign int, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
declare l record;
begin
  for l in select product_id, final_qty from order_lines where order_id = p_order and final_qty <> 0 loop
    insert into westlake_stock(product_id, on_hand) values (l.product_id, 0) on conflict (product_id) do nothing;
    update westlake_stock set on_hand = on_hand + p_sign * l.final_qty where product_id = l.product_id;
    insert into stock_moves(product_id, delta, reason, order_id, by_email) values (l.product_id, p_sign * l.final_qty, p_reason, p_order, me_email());
  end loop;
end $$;

-- trigger on orders: react to any status change, wherever it comes from
create or replace function orders_stock_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if stock_taken(new.status) and not stock_taken(old.status) then
      perform move_order_stock(new.id, -1, case when old.status = 'Cancelled' then 'restore' else 'order' end);
    elsif stock_taken(old.status) and not stock_taken(new.status) then
      perform move_order_stock(new.id, +1, case when new.status = 'Cancelled' then 'cancel' else 'order undo' end);
    end if;
  end if;
  return new;
end $$;
drop trigger if exists orders_stock on orders;
create trigger orders_stock after update of status on orders for each row execute function orders_stock_trigger();

-- trigger on order_lines: admin edits on an order that already took stock
create or replace function lines_stock_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
declare st text; d int;
begin
  select status into st from orders where id = coalesce(new.order_id, old.order_id);
  if not stock_taken(st) then return coalesce(new, old); end if;
  d := coalesce(new.final_qty, 0) - coalesce(case when tg_op = 'INSERT' then 0 else old.final_qty end, 0);
  if d <> 0 then
    insert into westlake_stock(product_id, on_hand) values (new.product_id, 0) on conflict (product_id) do nothing;
    update westlake_stock set on_hand = on_hand - d where product_id = new.product_id;
    insert into stock_moves(product_id, delta, reason, order_id, by_email) values (new.product_id, -d, 'edit', new.order_id, me_email());
  end if;
  return new;
end $$;
drop trigger if exists lines_stock on order_lines;
create trigger lines_stock after insert or update of final_qty on order_lines for each row execute function lines_stock_trigger();

-- manual count: sets the number and logs the adjustment
create or replace function save_westlake_count(p_counts jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare l jsonb; v_old int; v_new int; pid int;
begin
  if not is_production() then raise exception 'Production or admin only.'; end if;
  for l in select * from jsonb_array_elements(p_counts) loop
    pid := (l->>'product_id')::int; v_new := greatest(0, (l->>'on_hand')::int);
    select on_hand into v_old from westlake_stock where product_id = pid;
    insert into westlake_stock(product_id, on_hand, counted_at, counted_by)
    values (pid, v_new, now(), me_email())
    on conflict (product_id) do update set on_hand = excluded.on_hand, counted_at = now(), counted_by = me_email();
    if coalesce(v_old, 0) <> v_new then
      insert into stock_moves(product_id, delta, reason, by_email) values (pid, v_new - coalesce(v_old, 0), 'count', me_email());
    end if;
  end loop;
end $$;

-- viewers (owners) no longer see the user list; only admins do
drop policy if exists read_self on app_users;
create policy read_self on app_users for select using (email = me_email() or is_admin());
