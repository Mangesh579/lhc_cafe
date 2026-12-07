\echo '1. Trial balance (must be 0.00)'
SELECT COALESCE(SUM(debit) - SUM(credit), 0) AS difference FROM journal_lines;
\echo '2. Entries that do not balance (must be no rows)'
SELECT e.entry_no, SUM(l.debit) - SUM(l.credit) AS off FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id GROUP BY e.entry_no HAVING SUM(l.debit) <> SUM(l.credit);
\echo '3. Control accounts: lines without a party (must be no rows)'
SELECT account_code, count(*) FROM journal_lines WHERE (account_code = '1300' AND customer_id IS NULL) OR (account_code = '2100' AND supplier_id IS NULL) GROUP BY account_code;
\echo '4. Control account balances (compare with Receivables, Suppliers, TDS, Advance fees, Payroll, Drawer screens)'
SELECT account_code, SUM(debit) - SUM(credit) AS balance FROM journal_lines WHERE account_code IN ('1100','1300','1350','1460','2100','2250','2300','2330','2350','2360') GROUP BY account_code ORDER BY 1;
\echo '5. VAT stays off: VAT flag false, 2200 zero, no TI- numbers'
SELECT vat_enabled, vat_start_date FROM ledger_settings;
SELECT COALESCE(SUM(credit) - SUM(debit), 0) AS vat_2200 FROM journal_lines WHERE account_code = '2200';
\echo '6. Posting days by status'
SELECT status, count(*), min(day), max(day) FROM posting_days GROUP BY status ORDER BY 1;
