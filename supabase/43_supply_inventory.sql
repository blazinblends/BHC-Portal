-- 43_supply_inventory.sql : Production & Supply — stock of the supply items and purchase orders to suppliers (China, etc.)
-- Stock = sum of movements: initial count, receipts from a purchase order, manual adjustments, and (later) shipments to stores.

create table if not exists supply_pos (
  id          bigint generated always as identity primary key,
  po_number   text not null unique,
  supplier    text not null,
  ordered_on  date not null default (now() at time zone 'America/Chicago')::date,
  expected_on date,
  status      text not null default 'Ordered' check (status in ('Ordered','Partially received','Received','Cancelled')),
  note        text,
  created_by  text not null default me_email(),
  created_at  timestamptz not null default now()
);
create table if not exists supply_po_lines (
  po_id        bigint not null references supply_pos(id) on delete cascade,
  item_id      bigint not null references supply_items(id),
  qty_ordered  numeric not null check (qty_ordered > 0),
  qty_received numeric not null default 0,
  unit_cost    numeric,
  primary key (po_id, item_id)
);
create table if not exists supply_moves (
  id         bigint generated always as identity primary key,
  item_id    bigint not null references supply_items(id),
  kind       text not null check (kind in ('initial','receive','adjust','ship')),
  qty        numeric not null,                 -- + in, - out
  po_id      bigint references supply_pos(id) on delete set null,
  ref        text,                              -- store order number, etc.
  note       text,
  created_by text not null default me_email(),
  created_at timestamptz not null default now()
);
create index if not exists supply_moves_item on supply_moves(item_id, created_at desc);

alter table supply_pos enable row level security;
alter table supply_po_lines enable row level security;
alter table supply_moves enable row level security;
do $$ declare t text; begin
  foreach t in array array['supply_pos','supply_po_lines','supply_moves'] loop
    execute format('drop policy if exists read_%1$s on %1$s', t);
    execute format('create policy read_%1$s on %1$s for select using (is_production() or coalesce((select is_viewer from app_users where email = me_email() and active), false))', t);
  end loop;
end $$;
drop policy if exists write_supply_pos on supply_pos;
create policy write_supply_pos on supply_pos for all using (is_production()) with check (is_production());
drop policy if exists write_supply_po_lines on supply_po_lines;
create policy write_supply_po_lines on supply_po_lines for all using (is_production()) with check (is_production());

-- stock on hand and on order for each item
create or replace view supply_stock with (security_invoker = true) as
select i.id item_id,
  coalesce((select sum(m.qty) from supply_moves m where m.item_id = i.id), 0) on_hand,
  coalesce((select sum(greatest(l.qty_ordered - l.qty_received, 0)) from supply_po_lines l join supply_pos p on p.id = l.po_id
            where l.item_id = i.id and p.status in ('Ordered','Partially received')), 0) on_order,
  (select max(m.created_at) from supply_moves m where m.item_id = i.id) last_move
from supply_items i;
grant select on supply_stock to authenticated;

-- manual movement: kind 'initial' sets the count to p_qty; 'adjust' adds p_qty (negative to take out)
create or replace function supply_adjust(p_item bigint, p_kind text, p_qty numeric, p_note text)
returns numeric language plpgsql security definer set search_path = public as $$
declare cur numeric; d numeric;
begin
  if not is_production() then raise exception 'Only Production can change the supply stock.'; end if;
  if p_kind not in ('initial','adjust') then raise exception 'Unknown movement.'; end if;
  select coalesce(sum(qty), 0) into cur from supply_moves where item_id = p_item;
  d := case when p_kind = 'initial' then p_qty - cur else p_qty end;
  if p_kind = 'adjust' and nullif(trim(p_note), '') is null then raise exception 'Write the reason for the adjustment.'; end if;
  if d = 0 then return cur; end if;
  insert into supply_moves(item_id, kind, qty, note) values (p_item, p_kind, d, nullif(trim(p_note), ''));
  return cur + d;
end $$;

-- receive a purchase order (all or part): p_lines = [{item_id, qty}]
create or replace function supply_receive(p_po bigint, p_lines jsonb, p_note text)
returns text language plpgsql security definer set search_path = public as $$
declare r jsonb; v_left numeric; v_status text; v_num text;
begin
  if not is_production() then raise exception 'Only Production can receive orders.'; end if;
  select po_number into v_num from supply_pos where id = p_po and status in ('Ordered','Partially received');
  if v_num is null then raise exception 'This purchase order is not open.'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    if coalesce((r->>'qty')::numeric, 0) <= 0 then continue; end if;
    update supply_po_lines set qty_received = qty_received + (r->>'qty')::numeric where po_id = p_po and item_id = (r->>'item_id')::bigint;
    if not found then raise exception 'An item is not in this purchase order.'; end if;
    insert into supply_moves(item_id, kind, qty, po_id, ref, note) values ((r->>'item_id')::bigint, 'receive', (r->>'qty')::numeric, p_po, v_num, nullif(trim(p_note), ''));
  end loop;
  select sum(greatest(qty_ordered - qty_received, 0)) into v_left from supply_po_lines where po_id = p_po;
  v_status := case when coalesce(v_left, 0) = 0 then 'Received'
                   when exists (select 1 from supply_po_lines where po_id = p_po and qty_received > 0) then 'Partially received' else 'Ordered' end;
  update supply_pos set status = v_status where id = p_po;
  return v_status;
end $$;
grant execute on function supply_adjust(bigint, text, numeric, text), supply_receive(bigint, jsonb, text) to authenticated;
