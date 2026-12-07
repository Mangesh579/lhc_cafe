-- Rehearsal 1C, independent checks on reh1c: refunds of card and QR bills, payroll with an advance, overtime and a fine,
-- the VAT credit carried forward. From the source tables, against journal_entries / journal_lines.
\pset footer off
\echo 'A. The books: trial balance difference; unbalanced entries'
SELECT SUM(debit) - SUM(credit) AS difference FROM journal_lines;
SELECT e.entry_no FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id GROUP BY e.entry_no HAVING SUM(l.debit) <> SUM(l.credit);
\echo 'R1. The refunds on 22 Jan: every entry of the day (the card bill cancelled, the QR bill credited, the split bill cancelled)'
SELECT e.entry_no, e.kind, e.source_type, e.source_ref, string_agg(l.account_code || CASE WHEN l.debit > 0 THEN ' Dr ' || l.debit ELSE ' Cr ' || l.credit END, '; ' ORDER BY l.line_no) AS lines
FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.entry_date = '2027-01-22' AND e.source_type IN ('order', 'cash_movement', 'settlement') GROUP BY e.id ORDER BY e.id;
\echo 'R2. The QR bill''s credit: the correction recorded, and what the ledger has for it (4900, 2200, 1270, bank)'
SELECT c.id, c.original_order_id, c.correction_type, c.amount, (SELECT count(*) FROM cash_movements m WHERE m.reference = 'order:' || c.original_order_id) AS refund_movements,
       (SELECT count(*) FROM journal_entries e WHERE e.source_type = 'order' AND e.source_id = c.original_order_id AND e.kind = 'reverse') AS reversals FROM order_corrections c WHERE c.original_order_id = 757;
\echo 'R3. Machines after the card refund: 1250 / 1260 / 1270 against takings less settlements (cancelled bills out)'
SELECT (SELECT SUM(debit - credit) FROM journal_lines WHERE account_code = '1250') AS ledger_1250, (SELECT SUM(debit - credit) FROM journal_lines WHERE account_code = '1260') AS ledger_1260,
       (SELECT SUM(debit - credit) FROM journal_lines WHERE account_code = '1270') AS ledger_1270;
\echo 'R4. The drawer and 1100 at the last close'
SELECT (SELECT day FROM cash_days WHERE status = 'closed' ORDER BY day DESC LIMIT 1) AS last_close, (SELECT counted_closing FROM cash_days WHERE status = 'closed' ORDER BY day DESC LIMIT 1) AS counted,
       (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '1100' AND e.entry_date <= (SELECT day FROM cash_days WHERE status = 'closed' ORDER BY day DESC LIMIT 1)) AS ledger_1100;
\echo 'P1. Magh payroll: payslips (gross with overtime, TDS, gratuity, advance recovery, fine, net) against its PY entry'
SELECT p.employee_id, p.gross, p.ot_amount, p.tds, p.gratuity, p.advance_recovery, p.fine, p.net FROM payslips p JOIN payroll_runs r ON r.id = p.run_id WHERE r.bs_month = 10 ORDER BY 1;
SELECT l.account_code, SUM(l.debit) AS dr, SUM(l.credit) AS cr FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id JOIN payroll_runs r ON r.id = e.source_id
  WHERE e.source_type = 'payroll_run' AND e.kind = 'post' AND r.bs_month = 10 GROUP BY 1 ORDER BY 1;
\echo 'P2. The advance: 5,000 paid, 2,000 recovered = 1350 (staff advances) by employee'
SELECT (SELECT SUM(amount) FROM staff_advances WHERE status = 'active' AND kind = 'advance') AS advanced, (SELECT SUM(advance_recovery) FROM payslips) AS recovered,
       (SELECT SUM(debit - credit) FROM journal_lines WHERE account_code = '1350') AS ledger_1350;
\echo 'V1. The VAT returns: output, input, the credit in and out, paid; 2200 and 1450 after the payments'
SELECT voucher_no, bs_month, vat_output, vat_input, amount FROM tax_payments WHERE kind = 'vat_payment' AND status = 'active' ORDER BY bs_month;
SELECT (SELECT SUM(credit - debit) FROM journal_lines WHERE account_code = '2200') AS bal_2200, (SELECT SUM(debit - credit) FROM journal_lines WHERE account_code = '1450') AS bal_1450;
\echo 'V2. Magh by hand: tax invoices of Magh less those cancelled in Magh, against the 2200 movement of Magh'
SELECT (SELECT SUM(vat_amount) FROM orders WHERE tax_invoice_no IS NOT NULL AND (tax_invoice_at + interval '345 minutes')::date BETWEEN '2027-01-15' AND '2027-02-12') AS vat_invoiced,
       (SELECT SUM(vat_amount) FROM orders WHERE tax_invoice_no IS NOT NULL AND payment_status = 'cancelled' AND (tax_invoice_at + interval '345 minutes')::date BETWEEN '2027-01-15' AND '2027-02-12') AS vat_cancelled,
       (SELECT SUM(l.credit - l.debit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '2200' AND e.entry_date BETWEEN '2027-01-15' AND '2027-02-12' AND e.source_type IS DISTINCT FROM 'tax_payment') AS ledger_2200;
