\pset footer off
\echo 'G1 on main alone (reh1d_main): the L checks of Rehearsal 1D without the book filter'
\echo 'L1. LHC machine receivables (1250 / 1260 / 1270 / 1280) to the last LHC posted day: ledger vs takings (bills paid, and bills cancelled with a card refund) less machine refunds less settlements'
WITH lastp AS (SELECT max(day) AS d FROM posting_days ),
m(mode, acct, machine) AS (VALUES ('card_nabil','1250','nabil_pos'), ('card_hbl','1260','hbl_pos'), ('nabil_qr','1270','qr'), ('card_sulimha_nabil','1280','sulimha_nabil_pos'), ('card_sulimha_hbl','1280','sulimha_hbl_pos')),
taken AS (SELECT m.acct, SUM(p.amount) AS n FROM order_payments p JOIN orders o ON o.id = p.order_id JOIN m ON m.mode = p.mode, lastp
  WHERE (o.payment_status = 'paid' OR EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id AND c.kind = 'cancel')) AND NOT o.is_nc
    AND ((COALESCE(o.paid_at AT TIME ZONE 'UTC', o.created_at)) AT TIME ZONE 'UTC' + interval '345 minutes')::date BETWEEN '2026-11-17' AND lastp.d GROUP BY 1
  UNION ALL SELECT m.acct, SUM(r.amount) FROM customer_receipts r JOIN m ON m.mode = r.mode, lastp WHERE r.status = 'active' AND r.receipt_date BETWEEN '2026-11-17' AND lastp.d GROUP BY 1
  UNION ALL SELECT m.acct, -SUM(c.amount) FROM card_refunds c JOIN m ON m.mode = c.mode, lastp WHERE c.method = 'machine' AND c.day <= lastp.d GROUP BY 1
  UNION ALL SELECT m.acct, -SUM(s.gross) FROM settlements s JOIN m ON m.machine = s.machine, lastp WHERE s.status = 'active' AND s.settled_on <= lastp.d GROUP BY 1),
led AS (SELECT l.account_code AS acct, SUM(l.debit - l.credit) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id, lastp WHERE e.entry_date <= lastp.d AND l.account_code IN ('1250','1260','1270','1280') GROUP BY 1)
SELECT a.acct, COALESCE((SELECT n FROM led WHERE led.acct = a.acct), 0) AS ledger, COALESCE((SELECT SUM(n) FROM taken t WHERE t.acct = a.acct), 0) AS independent
FROM (VALUES ('1250'), ('1260'), ('1270'), ('1280')) a(acct) ORDER BY 1;

\echo 'L2. G1 card refunds and their LHC entries'
SELECT c.id, c.day, c.kind, c.mode, c.method, c.bank_account, c.amount,
  (SELECT string_agg(l.account_code || CASE WHEN l.debit > 0 THEN ' Dr ' || l.debit ELSE ' Cr ' || l.credit END, '; ' ORDER BY l.line_no) FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
    WHERE e.source_type = 'card_refund' AND e.source_id = c.id) AS lhc_entry
FROM card_refunds c ORDER BY c.id;

\echo 'L3. LHC: 4900 = credit notes + cash credits (D1) + card credits (G1); 1100 = the drawer at its last close'
SELECT (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '4900') AS ledger_4900,
  (SELECT COALESCE(SUM(n.subtotal), 0) FROM credit_notes n WHERE n.status = 'active' AND n.kind <> 'reissue')
  + (SELECT COALESCE(SUM(m.amount), 0) FROM cash_movements m WHERE m.status = 'active' AND m.account_code = '4900')
  + (SELECT COALESCE(SUM(c.amount), 0) FROM card_refunds c WHERE c.kind = 'credit')
  - (SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '2200' AND e.source_type IN ('cash_movement', 'card_refund') AND l.debit > 0) AS independent_before_vat;
SELECT d.day AS last_close, d.counted_closing AS drawer_counted,
  (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE l.account_code = '1100' AND e.entry_date <= d.day) AS ledger_1100
FROM cash_days d WHERE d.status = 'closed' ORDER BY d.day DESC LIMIT 1;

