-- Rehearsal 1B, independent checks: payroll, school fees, VAT and TDS recomputed from their source tables, against the
-- journal (journal_entries / journal_lines), never through the app. Run on the copy: psql -d reh1b -f independent1b.sql
\pset footer off
\set ON_ERROR_STOP 1

\echo 'A. The books: trial balance difference, unbalanced entries, control lines without a party'
SELECT SUM(debit) - SUM(credit) AS difference FROM journal_lines;
SELECT e.entry_no FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id GROUP BY e.entry_no HAVING SUM(l.debit) <> SUM(l.credit);
SELECT account_code, count(*) FROM journal_lines WHERE (account_code = '1300' AND customer_id IS NULL) OR (account_code = '2100' AND supplier_id IS NULL) GROUP BY 1;

\echo 'P1. Payroll by run: payslips (gross by department, TDS, gratuity, net) against the run''s PY entry'
WITH s AS (SELECT r.id, r.bs_month, SUM(p.gross) FILTER (WHERE p.department <> 'school') AS cafe_gross, SUM(p.gross) FILTER (WHERE p.department = 'school') AS school_gross,
    SUM(p.tds) AS tds, SUM(p.gratuity) AS gratuity, SUM(p.net) AS net, SUM(p.fine) AS fine, SUM(p.advance_recovery) AS recovery FROM payroll_runs r JOIN payslips p ON p.run_id = r.id GROUP BY r.id, r.bs_month),
j AS (SELECT e.source_id AS id, SUM(l.debit) FILTER (WHERE l.account_code = '6000') AS l6000, SUM(l.debit) FILTER (WHERE l.account_code = '6010') AS l6010,
    SUM(l.credit) FILTER (WHERE l.account_code = '2250') AS l2250, SUM(l.debit) FILTER (WHERE l.account_code = '6060') AS l6060, SUM(l.credit) FILTER (WHERE l.account_code = '2330') AS l2330,
    SUM(l.credit) FILTER (WHERE l.account_code = '2300') AS l2300 FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.source_type = 'payroll_run' AND e.kind = 'post' GROUP BY e.source_id)
SELECT s.bs_month, s.cafe_gross, j.l6000, s.school_gross, j.l6010, s.tds, j.l2250, s.gratuity, j.l6060, j.l2330, s.net, j.l2300 FROM s LEFT JOIN j ON j.id = s.id ORDER BY 1;
\echo 'P2. Salaries paid against 2300: net of every run less payments = the 2300 balance'
SELECT (SELECT SUM(net) FROM payslips) - (SELECT COALESCE(SUM(amount), 0) FROM salary_payments WHERE status = 'active') AS unpaid_from_payslips,
       (SELECT SUM(credit - debit) FROM journal_lines WHERE account_code = '2300') AS ledger_2300;

\echo 'S1. School: fees billed less credit notes less earned = 2350 (advance course fees)'
SELECT (SELECT SUM(total - vat_amount) FROM fee_invoices WHERE status = 'active') AS billed_before_vat,
       (SELECT COALESCE(SUM(part_2350), 0) FROM fee_credit_notes WHERE status = 'active') AS credited_2350,
       (SELECT COALESCE(SUM(l.credit - l.debit), 0) FROM journal_lines l WHERE l.account_code = '4100') AS earned_4100,
       (SELECT SUM(credit - debit) FROM journal_lines WHERE account_code = '2350') AS ledger_2350;
\echo 'S2. School: each fee customer''s balance (invoices - credit notes - receipts and TDS + refunds) against 1300'
WITH c AS (SELECT customer_id FROM fee_invoices UNION SELECT customer_id FROM fee_credit_notes),
inv AS (SELECT customer_id, SUM(total) n FROM fee_invoices WHERE status = 'active' GROUP BY 1),
cn AS (SELECT customer_id, SUM(total) n FROM fee_credit_notes WHERE status = 'active' GROUP BY 1),
rc AS (SELECT customer_id, SUM(amount + tds_amount) n FROM customer_receipts WHERE status = 'active' GROUP BY 1),
rf AS (SELECT customer_id, SUM(amount) n FROM fee_refunds WHERE status = 'active' GROUP BY 1),
led AS (SELECT customer_id, SUM(debit - credit) n FROM journal_lines WHERE account_code = '1300' GROUP BY 1)
SELECT c.customer_id, lc.name, COALESCE(inv.n, 0) - COALESCE(cn.n, 0) - COALESCE(rc.n, 0) + COALESCE(rf.n, 0) AS from_documents, COALESCE(led.n, 0) AS ledger_1300
FROM c JOIN loyalty_customers lc ON lc.id = c.customer_id LEFT JOIN inv ON inv.customer_id = c.customer_id LEFT JOIN cn ON cn.customer_id = c.customer_id LEFT JOIN rc ON rc.customer_id = c.customer_id
  LEFT JOIN rf ON rf.customer_id = c.customer_id LEFT JOIN led ON led.customer_id = c.customer_id ORDER BY 1;

\echo 'V1. VAT on sales in Poush: tax invoices less credit notes, against the 2200 movement before the VAT payment'
SELECT (SELECT COALESCE(SUM(vat_amount), 0) FROM orders WHERE payment_status = 'paid' AND tax_invoice_no IS NOT NULL AND (paid_at + interval '345 minutes')::date BETWEEN '2026-12-16' AND '2027-01-14') AS vat_on_invoices,
       (SELECT COALESCE(SUM(vat_amount), 0) FROM credit_notes WHERE status = 'active' AND note_date BETWEEN '2026-12-16' AND '2027-01-14') AS vat_on_credit_notes,
       (SELECT COALESCE(SUM(l.credit - l.debit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '2200' AND e.entry_date BETWEEN '2026-12-16' AND '2027-01-14' AND e.source_type IS DISTINCT FROM 'tax_payment') AS ledger_2200_movement;
\echo 'V2. Input VAT claimed (purchase bills and expenses) against 1450'
SELECT (SELECT COALESCE(SUM(vat_amount), 0) FROM purchase_bills WHERE status = 'active' AND input_vat_claimed) + (SELECT COALESCE(SUM(vat_amount), 0) FROM expenses WHERE status = 'active' AND input_vat_claimed) AS input_vat_documents,
       (SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '1450' AND e.source_type IS DISTINCT FROM 'tax_payment') AS ledger_1450_movement;
\echo 'V3. The VAT payment: output - input = paid; after it 2200 and 1450 are clear'
SELECT voucher_no, bs_month, vat_output, vat_input, amount, (SELECT SUM(credit - debit) FROM journal_lines WHERE account_code = '2200') AS bal_2200, (SELECT SUM(debit - credit) FROM journal_lines WHERE account_code = '1450') AS bal_1450 FROM tax_payments WHERE kind = 'vat_payment' AND status = 'active';
\echo 'V4. Tax invoice numbers: gap-free, abbreviated or full'
SELECT tax_invoice_no, tax_invoice_kind, total_amount, vat_amount, other_party_name, loyalty_customer_id FROM orders WHERE tax_invoice_no IS NOT NULL ORDER BY tax_invoice_no;

\echo 'T1. TDS withheld by LHC: expenses + payslips + supplier payments - deposits = 2250'
SELECT (SELECT COALESCE(SUM(tds_amount), 0) FROM expenses WHERE status = 'active') AS tds_expenses, (SELECT COALESCE(SUM(tds), 0) FROM payslips) AS tds_salaries,
       (SELECT COALESCE(SUM(tds_amount), 0) FROM supplier_payments WHERE status = 'active') AS tds_supplier_payments,
       (SELECT COALESCE(SUM(amount), 0) FROM tax_payments WHERE status = 'active' AND kind = 'tds_deposit') AS deposited,
       (SELECT SUM(credit - debit) FROM journal_lines WHERE account_code = '2250') AS ledger_2250;
\echo 'T2. TDS withheld from LHC (receipts) = 1460'
SELECT (SELECT SUM(tds_amount) FROM customer_receipts WHERE status = 'active') AS receipts_tds, (SELECT SUM(debit - credit) FROM journal_lines WHERE account_code = '1460') AS ledger_1460;

\echo 'C1. Cash: the last counted drawer against 1100'
SELECT (SELECT day FROM cash_days WHERE status = 'closed' ORDER BY day DESC LIMIT 1) AS last_close, (SELECT counted_closing FROM cash_days WHERE status = 'closed' ORDER BY day DESC LIMIT 1) AS counted,
       (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '1100' AND e.entry_date <= (SELECT day FROM cash_days WHERE status = 'closed' ORDER BY day DESC LIMIT 1)) AS ledger_1100;
