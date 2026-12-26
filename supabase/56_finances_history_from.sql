-- Finances: the history cut-off. Data before this date is left out of every Finances report
-- (set by Rafael: Jan 1 2026, the first full month with US Foods invoices).
alter table fin_settings add column if not exists history_from date default '2026-01-01';
update fin_settings set history_from = '2026-01-01' where history_from is null;
