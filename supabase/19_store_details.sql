-- 19_store_details.sql : more details per store (set in Workspace → Stores)
alter table stores add column if not exists address text;
alter table stores add column if not exists manager_name text;   -- the person who runs the store (the login account is set in Users & Permissions)
