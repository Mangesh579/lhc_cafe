-- Rehearsal 1, independent checks: straight from journal_entries / journal_lines and from the source tables, never through
-- the app. Period: 2026-11-17 (ledger start) .. :to. Run: psql -v to="'2026-12-07'" -v dir=<out dir> -f independent.sql
\pset footer off
\set ON_ERROR_STOP 1

-- A. Day book from the journal: every line of every entry in the period
\copy (SELECT e.entry_date, e.entry_no, e.voucher_type, l.line_no, l.account_code, COALESCE(l.customer_id::text, '') AS customer_id, COALESCE(l.supplier_id::text, '') AS supplier_id, l.debit, l.credit FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.entry_date BETWEEN '2026-11-17' AND '2026-12-07' ORDER BY e.entry_date, e.id, l.line_no) TO './daybook_sql.csv' CSV HEADER
\echo 'A. Day book totals from the journal (vouchers, lines, debit, credit)'
SELECT count(DISTINCT e.id) AS vouchers, count(*) AS lines, SUM(l.debit) AS debit, SUM(l.credit) AS credit FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.entry_date BETWEEN '2026-11-17' AND '2026-12-07';
\echo 'A2. Day totals from the journal'
SELECT e.entry_date, count(DISTINCT e.id) AS vouchers, SUM(l.debit) AS debit, SUM(l.credit) AS credit FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.entry_date BETWEEN '2026-11-17' AND '2026-12-07' GROUP BY 1 ORDER BY 1;

-- B. Trial balance from the journal: period debit and credit, closing by account
\copy (SELECT l.account_code, a.name, SUM(l.debit) AS period_dr, SUM(l.credit) AS period_cr, GREATEST(SUM(l.debit - l.credit), 0) AS closing_dr, GREATEST(SUM(l.credit - l.debit), 0) AS closing_cr FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id JOIN accounts a ON a.code = l.account_code WHERE e.entry_date <= '2026-12-07' GROUP BY 1, 2 ORDER BY 1) TO './tb_sql.csv' CSV HEADER
\echo 'B. Trial balance from the journal: totals'
SELECT SUM(l.debit) AS period_dr, SUM(l.credit) AS period_cr, SUM(l.debit) - SUM(l.credit) AS difference FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.entry_date <= '2026-12-07';

-- C. Receivables from the source tables (credit invoices less receipts with their TDS, less credit notes), by customer
\echo 'C. Receivables from the source tables'
WITH inv AS (SELECT o.loyalty_customer_id AS c, SUM(p.amount) AS n FROM order_payments p JOIN orders o ON o.id = p.order_id WHERE p.mode = 'credit' AND o.payment_status = 'paid' GROUP BY 1),
rc AS (SELECT customer_id AS c, SUM(amount + tds_amount) AS n FROM customer_receipts WHERE status = 'active' GROUP BY 1),
cn AS (SELECT customer_id AS c, SUM(total) AS n FROM credit_notes WHERE status = 'active' AND kind <> 'reissue' GROUP BY 1)
SELECT c.id, c.name, COALESCE(inv.n, 0) AS invoiced, COALESCE(rc.n, 0) AS received, COALESCE(cn.n, 0) AS credit_notes, COALESCE(inv.n, 0) - COALESCE(rc.n, 0) - COALESCE(cn.n, 0) AS balance
FROM loyalty_customers c LEFT JOIN inv ON inv.c = c.id LEFT JOIN rc ON rc.c = c.id LEFT JOIN cn ON cn.c = c.id WHERE inv.n IS NOT NULL OR rc.n IS NOT NULL OR cn.n IS NOT NULL ORDER BY 1;
\echo 'C2. 1300 in the journal by customer'
SELECT customer_id, SUM(debit - credit) AS balance FROM journal_lines WHERE account_code = '1300' GROUP BY 1 ORDER BY 1;

-- D. Payables from the source tables (credit bills less payments with their TDS, less debit notes), by supplier
\echo 'D. Payables from the source tables'
WITH b AS (SELECT supplier_id AS s, SUM(total) AS n FROM purchase_bills WHERE status = 'active' AND terms = 'credit' GROUP BY 1),
p AS (SELECT supplier_id AS s, SUM(amount + COALESCE(tds_amount, 0)) AS n FROM supplier_payments WHERE status = 'active' GROUP BY 1),
d AS (SELECT supplier_id AS s, SUM(total) AS n FROM debit_notes WHERE status = 'active' GROUP BY 1)
SELECT s.id, s.name, COALESCE(b.n, 0) AS billed, COALESCE(p.n, 0) AS paid, COALESCE(d.n, 0) AS debit_notes, COALESCE(b.n, 0) - COALESCE(p.n, 0) - COALESCE(d.n, 0) AS balance
FROM suppliers s LEFT JOIN b ON b.s = s.id LEFT JOIN p ON p.s = s.id LEFT JOIN d ON d.s = s.id ORDER BY 1;
\echo 'D2. 2100 in the journal by supplier (credit balance negative)'
SELECT supplier_id, SUM(debit - credit) AS balance FROM journal_lines WHERE account_code = '2100' GROUP BY 1 ORDER BY 1;

-- E. TDS payable and receivable from the source tables
\echo 'E. TDS withheld by LHC (expenses + supplier payments - deposits) and TDS withheld from LHC (receipts)'
SELECT (SELECT COALESCE(SUM(tds_amount), 0) FROM expenses WHERE status = 'active') AS tds_expenses,
       (SELECT COALESCE(SUM(tds_amount), 0) FROM supplier_payments WHERE status = 'active') AS tds_supplier_payments,
       (SELECT COALESCE(SUM(amount), 0) FROM tax_payments WHERE status = 'active' AND kind <> 'vat_payment') AS tds_deposited,
       (SELECT COALESCE(SUM(credit - debit), 0) FROM journal_lines WHERE account_code = '2250') AS ledger_2250,
       (SELECT COALESCE(SUM(tds_amount), 0) FROM customer_receipts WHERE status = 'active') AS tds_receipts,
       (SELECT COALESCE(SUM(debit - credit), 0) FROM journal_lines WHERE account_code = '1460') AS ledger_1460;

-- F. VAT stays off
\echo 'F. VAT: flag, VAT on bills, TI numbers, 2200, input VAT claimed'
SELECT (SELECT vat_enabled FROM ledger_settings) AS vat_enabled, (SELECT COALESCE(SUM(vat_amount), 0) FROM orders WHERE payment_status = 'paid') AS vat_on_bills,
       (SELECT count(*) FROM orders WHERE tax_invoice_no IS NOT NULL) AS ti_bills, (SELECT COALESCE(SUM(credit - debit), 0) FROM journal_lines WHERE account_code = '2200') AS ledger_2200,
       (SELECT count(*) FROM expenses WHERE input_vat_claimed) + (SELECT count(*) FROM purchase_bills WHERE input_vat_claimed) AS input_vat_claimed_docs;

-- G. Cash: the drawer's last counted close against 1100
\echo 'G. Drawer last close against 1100'
SELECT (SELECT counted_closing FROM cash_days WHERE day <= '2026-12-07' AND status = 'closed' ORDER BY day DESC LIMIT 1) AS last_counted, (SELECT SUM(debit - credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '1100' AND e.entry_date <= '2026-12-07') AS ledger_1100;

-- H. Sales: paid bills by Nepal day against 4000 + 4010 + 4020 - 4950 (VAT off), the period
\echo 'H. Net sales: bills against the ledger'
SELECT (SELECT SUM(total_amount) FROM orders WHERE payment_status = 'paid' AND NOT COALESCE(is_nc, false) AND (paid_at + interval '345 minutes')::date BETWEEN '2026-11-17' AND '2026-12-07') AS bills,
       (SELECT SUM(credit - debit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code IN ('4000', '4010', '4020', '4950', '4900') AND e.entry_date BETWEEN '2026-11-17' AND '2026-12-07') AS ledger_net_sales;
