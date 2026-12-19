-- 18_workspace_stores.sql : stores belong to the workspace (every module uses the same list).
-- Only the master account adds or changes stores, from the Workspace menu → Stores.
drop policy if exists admin_stores on stores;
create policy admin_stores on stores for all using (is_master()) with check (is_master());
