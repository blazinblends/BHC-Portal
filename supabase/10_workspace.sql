-- 10_workspace.sql : BHC Workspace — modules (desktop icons) and which users see each module.
-- One account per person (app_users). Each module keeps its own roles inside.

create table if not exists modules (
  key          text primary key,           -- 'production', later 'maintenance', 'evaluations'…
  name         text not null,
  description  text,
  icon         text,
  sort         int not null default 0,
  active       boolean not null default true
);

create table if not exists user_modules (
  email       text not null references app_users(email) on update cascade on delete cascade,
  module_key  text not null references modules(key) on update cascade on delete cascade,
  granted_at  timestamptz not null default now(),
  primary key (email, module_key)
);

alter table modules enable row level security;
alter table user_modules enable row level security;
drop policy if exists read_modules on modules;
create policy read_modules on modules for select using (auth.role() = 'authenticated');
drop policy if exists admin_modules on modules;
create policy admin_modules on modules for all using (is_admin()) with check (is_admin());
drop policy if exists read_user_modules on user_modules;
create policy read_user_modules on user_modules for select using (email = me_email() or is_admin());
drop policy if exists admin_user_modules on user_modules;
create policy admin_user_modules on user_modules for all using (is_admin()) with check (is_admin());

insert into modules(key, name, description, icon, sort)
values ('production', 'Production & Logistics', 'Spice & sauce orders, production list, stock and ingredient cost', 'box', 1)
on conflict (key) do nothing;

-- everyone who already uses the portal keeps Production & Logistics
insert into user_modules(email, module_key)
select email, 'production' from app_users
on conflict do nothing;

-- people added from Production & Logistics → Admin → Users get that module automatically
create or replace function grant_production_module() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into user_modules(email, module_key) values (new.email, 'production') on conflict do nothing;
  return new;
end $$;
drop trigger if exists app_users_grant_production on app_users;
create trigger app_users_grant_production after insert on app_users
for each row execute function grant_production_module();
