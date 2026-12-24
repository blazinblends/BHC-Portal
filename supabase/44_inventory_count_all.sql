-- 44_inventory_count_all.sql : every count covers every item; only the vendors ticked for today go into the order.
alter table inv_lines add column if not exists ordered boolean not null default true;

create or replace function submit_inventory(p_store text, p_manager text, p_lines jsonb)
returns text language plpgsql security definer set search_path = public as $$
declare r text := inv_role(); v_id bigint; v_code text;
begin
  if r is null or r = 'viewer' then raise exception 'You can''t submit counts.'; end if;
  if r = 'store' and p_store is distinct from inv_my_store() then raise exception 'You can only count your own store.'; end if;
  if not exists (select 1 from stores where code = p_store) then raise exception 'Unknown store.'; end if;
  if nullif(trim(p_manager), '') is null then raise exception 'Type your name.'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then raise exception 'Nothing was counted.'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l where nullif(l->>'on_hand', '') is null) then raise exception 'Count every item (type 0 if there is none).'; end if;
  v_code := p_store || '-' || to_char(now() at time zone 'America/Chicago', 'YYYYMMDD-HH24MISS');
  insert into inv_submissions(code, store_code, manager) values (v_code, p_store, trim(p_manager)) returning id into v_id;
  insert into inv_lines(submission_id, item_id, vendor, item, unit, par, on_hand, to_order, actual_order, ordered)
  select v_id, i.id, i.vendor, i.name, i.unit, coalesce(p.par, 0), (l->>'on_hand')::numeric,
         greatest(0, ceil(coalesce(p.par, 0) - (l->>'on_hand')::numeric)),
         nullif(l->>'actual_order', '')::numeric, coalesce((l->>'order')::boolean, true)
  from jsonb_array_elements(p_lines) l
  join inv_items i on i.id = (l->>'item_id')::bigint
  left join inv_pars p on p.item_id = i.id and p.store_code = p_store;
  return v_code;
end $$;
select 'ok44' r;
