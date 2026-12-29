-- 79: invoices already in the expenses (same vendor, invoice # and total, within 2 cents) leave the review list by
-- themselves: linked to that expense (the file stays with it). Same # with another total still waits for review.
update fin_invoices i set status = 'approved', expense_id = i.dup_expense_id, decided_by = 'auto: already recorded', decided_at = now()
from fin_vendors v
where v.id = i.vendor_id and i.status = 'review' and i.dup_expense_id is not null and i.total is not null
  and abs(i.total - (select sum(amount) from fin_expenses e where e.vendor = v.name and e.invoice_no = i.invoice_no)) <= 0.02;
