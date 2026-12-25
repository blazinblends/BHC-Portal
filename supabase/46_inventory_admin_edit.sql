-- Store Inventory: only the inventory admin can change or delete a count once it is submitted.
-- Every change is kept: who, when, which item, what it was and what it is now.

alter table inv_submissions add column if not exists edited_at timestamptz;
alter table inv_submissions add column if not exists edited_by text;

create table if not exists inv_edits (
  id            bigint generated always as identity primary key,
  submission_id bigint not null references inv_submissions(id) on delete cascade,
  vendor        text not null,
  item          text not null,
  field         text not null,               -- on_hand | actual_order
  old_value     numeric,
  new_value     numeric,
  edited_by     text not null default me_email(),
  edited_at     timestamptz not null default now()
);
alter table inv_edits enable row level security;
drop policy if exists read_inv_edits on inv_edits;
create policy read_inv_edits on inv_edits for select using (inv_role() in ('admin', 'viewer'));

-- p_lines: [{vendor, item, on_hand, actual_order}] — only the lines that changed
create or replace function inv_edit_count(p_id bigint, p_lines jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare l jsonb; cur inv_lines; v_oh numeric; v_ao numeric; n int := 0;
begin
  if inv_role() is distinct from 'admin' then raise exception 'Only the inventory admin can change a submitted count.'; end if;
  for l in select * from jsonb_array_elements(coalesce(p_lines, '[]'::jsonb)) loop
    select * into cur from inv_lines where submission_id = p_id and vendor = l->>'vendor' and item = l->>'item';
    if not found then continue; end if;
    v_oh := nullif(l->>'on_hand', '')::numeric;
    v_ao := nullif(l->>'actual_order', '')::numeric;
    if v_oh is null then raise exception 'On hand can''t be empty (type 0 if there is none).'; end if;
    if v_oh is distinct from cur.on_hand then
      insert into inv_edits(submission_id, vendor, item, field, old_value, new_value) values (p_id, cur.vendor, cur.item, 'on_hand', cur.on_hand, v_oh); n := n + 1;
    end if;
    if v_ao is distinct from cur.actual_order then
      insert into inv_edits(submission_id, vendor, item, field, old_value, new_value) values (p_id, cur.vendor, cur.item, 'actual_order', cur.actual_order, v_ao); n := n + 1;
    end if;
    update inv_lines set on_hand = v_oh, actual_order = v_ao, to_order = greatest(0, ceil(coalesce(par, 0) - v_oh))
      where submission_id = p_id and vendor = cur.vendor and item = cur.item;
  end loop;
  if n > 0 then update inv_submissions set edited_at = now(), edited_by = me_email() where id = p_id; end if;
end $$;
grant execute on function inv_edit_count(bigint, jsonb) to authenticated;
select 'ok46' r;
