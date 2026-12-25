-- 50_finances_categories.sql : two categories outside the stores' P&L, and the rules that sort purchased items.
--  · production: spice-blend ingredients and production supplies (Production & Supply), never a store's food cost
--  · equipment: fryers, refrigeration, furniture (capital spending), not an operating expense
alter table fin_expenses drop constraint if exists fin_expenses_category_check;
alter table fin_expenses add constraint fin_expenses_category_check
  check (category in ('food','beverage','packaging','production','rent','utilities','repairs','marketing','supplies','fees','equipment','other'));

-- an item whose name contains `pattern` (any case) always goes to `category` when invoices are imported
create table if not exists fin_item_rules (
  id         serial primary key,
  pattern    text not null unique,
  category   text not null,
  note       text,
  created_at timestamptz not null default now()
);
alter table fin_item_rules enable row level security;
drop policy if exists m on fin_item_rules;
create policy m on fin_item_rules for all using (is_master()) with check (is_master());
-- the spice-blend ingredients in Production & Supply (Ingredient cost)
insert into fin_item_rules (pattern, category, note) values
  ('paprika', 'production', 'Spice blend ingredient'), ('garlic', 'production', 'Spice blend ingredient'),
  ('cumin', 'production', 'Spice blend ingredient'), ('black pepper', 'production', 'Spice blend ingredient'),
  ('sea salt', 'production', 'Spice blend ingredient'), ('cayenne', 'production', 'Spice blend ingredient'),
  ('habanero', 'production', 'Spice blend ingredient'), ('scorpion', 'production', 'Spice blend ingredient'),
  ('carolina reaper', 'production', 'Spice blend ingredient'), ('lemon pepper', 'production', 'Spice blend ingredient'),
  ('worcestershire', 'production', 'Spice blend ingredient')
on conflict (pattern) do nothing;
