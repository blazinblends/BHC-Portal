-- 07_production_batches.sql : finished batches add to production stock automatically
create table if not exists production_batches (
  id          bigserial primary key,
  product_id  int references products(id) on delete cascade,
  qty         int not null check (qty > 0),
  at          timestamptz not null default now(),
  by_email    text,
  note        text
);
alter table production_batches enable row level security;
drop policy if exists read_batches on production_batches;
create policy read_batches on production_batches for select using (can_view_all());

create or replace function record_production(p_product int, p_qty int, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_production() then raise exception 'Chief of Production or admin only.'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'Type how many units were produced.'; end if;
  insert into production_batches(product_id, qty, by_email, note) values (p_product, p_qty, me_email(), nullif(trim(p_note), ''));
  insert into westlake_stock(product_id, on_hand) values (p_product, 0) on conflict (product_id) do nothing;
  update westlake_stock set on_hand = on_hand + p_qty where product_id = p_product;
  insert into stock_moves(product_id, delta, reason, by_email) values (p_product, p_qty, 'production', me_email());
end $$;

-- undo a batch typed by mistake (admin)
create or replace function delete_production(p_batch bigint)
returns void language plpgsql security definer set search_path = public as $$
declare b production_batches;
begin
  if not is_admin() then raise exception 'Admin only.'; end if;
  select * into b from production_batches where id = p_batch;
  if not found then return; end if;
  update westlake_stock set on_hand = on_hand - b.qty where product_id = b.product_id;
  insert into stock_moves(product_id, delta, reason, by_email) values (b.product_id, -b.qty, 'production undo', me_email());
  delete from production_batches where id = p_batch;
end $$;

grant execute on function record_production(int,int,text), delete_production(bigint) to authenticated;
