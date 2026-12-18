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

-- ── Approved production list ──────────────────────────────────────────────
-- The admin approves the list. If the Chief of Production can't make the suggested
-- amount (missing ingredient, or more is needed), the admin changes that product's
-- number here; the chief then sees and produces the approved number.
create table if not exists production_plan (
  product_id  int primary key references products(id) on delete cascade,
  qty         int not null check (qty >= 0),
  set_at      timestamptz not null default now(),
  set_by      text
);
alter table production_plan enable row level security;
drop policy if exists read_plan on production_plan;
create policy read_plan on production_plan for select using (can_view_all());

-- admin sets the approved number for a product; null puts it back to the suggested one
create or replace function set_production_plan(p_product int, p_qty int)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the admin can change the production list.'; end if;
  if p_qty is null then
    delete from production_plan where product_id = p_product;
  else
    if p_qty < 0 then raise exception 'The number can''t be negative.'; end if;
    insert into production_plan(product_id, qty, set_by) values (p_product, p_qty, me_email())
    on conflict (product_id) do update set qty = excluded.qty, set_at = now(), set_by = me_email();
  end if;
end $$;

-- Done: the chief always records the approved number (admin's change, else the suggested one).
-- The admin may record another number. Once done, the admin's change is cleared for next time.
create or replace function record_production(p_product int, p_qty int, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_qty int;
begin
  if not is_production() then raise exception 'Chief of Production or admin only.'; end if;
  if is_admin() and p_qty is not null then
    v_qty := p_qty;
  else
    select coalesce((select qty from production_plan where product_id = p_product),
                    (select produce from production_list where product_id = p_product), 0) into v_qty;
  end if;
  if coalesce(v_qty, 0) <= 0 then raise exception 'Nothing to produce for this product.'; end if;
  insert into production_batches(product_id, qty, by_email, note) values (p_product, v_qty, me_email(), nullif(trim(p_note), ''));
  insert into westlake_stock(product_id, on_hand) values (p_product, 0) on conflict (product_id) do nothing;
  update westlake_stock set on_hand = on_hand + v_qty where product_id = p_product;
  insert into stock_moves(product_id, delta, reason, by_email) values (p_product, v_qty, 'production', me_email());
  delete from production_plan where product_id = p_product;
end $$;

grant execute on function set_production_plan(int,int), record_production(int,int,text) to authenticated;
