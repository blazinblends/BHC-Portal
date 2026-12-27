-- what was bought on each supplier invoice, product by product (PFG, US Foods, WebstaurantStore exports)
-- matched to fin_expenses by vendor + invoice_no; read by anyone who can read Finances
create table if not exists fin_expense_items (
  id          bigserial primary key,
  vendor      text not null,
  invoice_no  text not null,
  item        text not null,
  brand       text,
  pack        text,
  qty         numeric,
  unit_price  numeric(12,2),
  amount      numeric(12,2)
);
create index if not exists fin_expense_items_inv on fin_expense_items(vendor, invoice_no);
alter table fin_expense_items enable row level security;
drop policy if exists fin_read on fin_expense_items;   create policy fin_read on fin_expense_items for select using (fin_can_read());
drop policy if exists fin_master on fin_expense_items; create policy fin_master on fin_expense_items for all using (is_master()) with check (is_master());
