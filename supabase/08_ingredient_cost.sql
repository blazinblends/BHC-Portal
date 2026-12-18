-- 08_ingredient_cost.sql : Ingredient Cost (admin) — ingredients as bought, price history, recipes
-- Only the admin and the view-only owners can see costs; only the admin can change them.

create or replace function can_see_costs() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select is_admin or is_viewer from app_users where email = me_email() and active), false)
$$;
grant execute on function can_see_costs() to authenticated;

-- an ingredient as it is bought: e.g. "case 4 × 5 lb" = pack_qty 20, pack_unit 'lb'
create table if not exists ingredients (
  id            serial primary key,
  name          text not null unique,
  supplier      text,
  pack_desc     text,                 -- how it comes, in words: "case 4 × 5 lb"
  pack_qty      numeric not null check (pack_qty > 0),
  pack_unit     text not null check (pack_unit in ('lb','oz','kg','g','gal','qt','cup','fl_oz','l','ml','each')),
  cup_weight_oz numeric check (cup_weight_oz > 0),   -- weight of 1 cup, to go between volume and weight
  cup_note      text,
  active        boolean not null default true,
  sort          int not null default 0
);

-- every purchase price (from the invoice); the newest one is used
create table if not exists ingredient_prices (
  id            bigserial primary key,
  ingredient_id int not null references ingredients(id) on delete cascade,
  price         numeric not null check (price >= 0),   -- price of one pack, before tax
  tax_pct       numeric not null default 0 check (tax_pct >= 0),
  bought_on     date,
  invoice       text,
  note          text,
  created_at    timestamptz not null default now(),
  by_email      text default me_email()
);
create index if not exists ingredient_prices_ing on ingredient_prices(ingredient_id, bought_on desc, created_at desc);

-- how many units (bags / buckets) one batch gives
create table if not exists recipes (
  product_id  int primary key references products(id) on delete cascade,
  batch_name  text,
  batch_yield numeric check (batch_yield > 0),
  note        text
);
create table if not exists recipe_lines (
  id            bigserial primary key,
  product_id    int not null references recipes(product_id) on delete cascade,
  ingredient_id int not null references ingredients(id),
  qty           numeric not null check (qty > 0),
  unit          text not null check (unit in ('lb','oz','kg','g','gal','qt','cup','fl_oz','l','ml','each')),
  sort          int not null default 0
);

alter table ingredients enable row level security;
alter table ingredient_prices enable row level security;
alter table recipes enable row level security;
alter table recipe_lines enable row level security;
do $$ declare t text; begin
  foreach t in array array['ingredients','ingredient_prices','recipes','recipe_lines'] loop
    execute format('drop policy if exists read_%1$s on %1$s', t);
    execute format('create policy read_%1$s on %1$s for select using (can_see_costs())', t);
    execute format('drop policy if exists admin_%1$s on %1$s', t);
    execute format('create policy admin_%1$s on %1$s for all using (is_admin()) with check (is_admin())', t);
  end loop;
end $$;

-- Starting prices and recipes are entered in the portal (Admin → Ingredient Cost), not kept in this public repo.
