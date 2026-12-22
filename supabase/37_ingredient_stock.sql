-- 37_ingredient_stock.sql : ingredient stock at the production facility, counted by hand.
-- Recommended stock of each ingredient = what the recipes use to make the finished-product PAR × a cover the admin sets
-- (e.g. 2 = ingredients for twice the PAR). Production sees ingredient names and pack sizes only, never prices.

create table if not exists ingredient_stock (
  ingredient_id int primary key references ingredients(id) on delete cascade,
  on_hand       numeric not null default 0 check (on_hand >= 0),   -- in packs (e.g. 2.5 cases)
  counted_at    timestamptz,
  counted_by    text
);
alter table ingredient_stock enable row level security;
drop policy if exists r on ingredient_stock;
create policy r on ingredient_stock for select using (is_production() or can_see_costs());

create table if not exists production_settings (
  id              int primary key default 1 check (id = 1),
  ingredient_cover numeric not null default 1 check (ingredient_cover >= 0)
);
insert into production_settings(id) values (1) on conflict do nothing;
alter table production_settings enable row level security;
drop policy if exists r on production_settings;
create policy r on production_settings for select using (auth.uid() is not null);

-- everything the ingredient card needs, without prices
create or replace function ingredient_stock_data() returns jsonb
language sql stable security definer set search_path = public as $$
  select case when not (is_production() or can_see_costs()) then null else jsonb_build_object(
    'cover', (select ingredient_cover from production_settings where id = 1),
    'ings', coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'supplier', i.supplier, 'pack_desc', i.pack_desc, 'pack_qty', i.pack_qty,
              'pack_unit', i.pack_unit, 'cup_weight_oz', i.cup_weight_oz, 'sort', i.sort) order by i.sort, i.name) from ingredients i where i.active), '[]'::jsonb),
    'recipes', coalesce((select jsonb_agg(jsonb_build_object('product_id', product_id, 'batch_yield', batch_yield)) from recipes), '[]'::jsonb),
    'lines', coalesce((select jsonb_agg(jsonb_build_object('product_id', product_id, 'ingredient_id', ingredient_id, 'qty', qty, 'unit', unit)) from recipe_lines), '[]'::jsonb),
    'stock', coalesce((select jsonb_agg(to_jsonb(s)) from ingredient_stock s), '[]'::jsonb)
  ) end
$$;
grant execute on function ingredient_stock_data() to authenticated;

create or replace function save_ingredient_count(p_counts jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare l jsonb;
begin
  if not is_production() then raise exception 'Production or admin only.'; end if;
  for l in select * from jsonb_array_elements(p_counts) loop
    insert into ingredient_stock(ingredient_id, on_hand, counted_at, counted_by)
    values ((l->>'ingredient_id')::int, greatest(0, (l->>'on_hand')::numeric), now(), me_email())
    on conflict (ingredient_id) do update set on_hand = excluded.on_hand, counted_at = now(), counted_by = me_email();
  end loop;
end $$;
grant execute on function save_ingredient_count(jsonb) to authenticated;

create or replace function set_ingredient_cover(p_cover numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Only the admin can change this.'; end if;
  if p_cover is null or p_cover < 0 then raise exception 'Type 0 or more.'; end if;
  update production_settings set ingredient_cover = p_cover where id = 1;
end $$;
grant execute on function set_ingredient_cover(numeric) to authenticated;
