SELECT e.entry_date, count(DISTINCT e.id) AS entries, md5(string_agg(e.entry_no || '|' || l.account_code || '|' || l.debit || '|' || l.credit || '|' || COALESCE(l.customer_id, 0) || '|' || COALESCE(l.supplier_id, 0), ';' ORDER BY e.id, l.line_no)) AS fingerprint
FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.entry_date <= '2026-12-07' GROUP BY 1 ORDER BY 1;
