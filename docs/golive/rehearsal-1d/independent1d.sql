-- Rehearsal 1D, independent checks on the main + H2b copy (reh1d): straight from the source tables, against
-- journal_entries / journal_lines, book by book. Nothing here calls the app. Each check prints the two figures side by side.
\pset footer off
\set lhc_to '''2027-05-15'''

\echo 'A1. Each book balances; no unbalanced entry; no line in an account of the other book'
SELECT e.book, SUM(l.debit) - SUM(l.credit) AS difference, count(DISTINCT e.id) AS entries FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id GROUP BY e.book ORDER BY 1;
SELECT e.book, e.entry_no FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id GROUP BY e.book, e.entry_no HAVING SUM(l.debit) <> SUM(l.credit);
SELECT count(*) AS lines_in_the_wrong_book FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.code = l.account_code WHERE a.book <> e.book;
SELECT count(*) AS sulimha_entries_before_its_start FROM journal_entries e WHERE e.book = 'sulimha' AND e.entry_date < (SELECT start_date FROM ledger_settings WHERE book = 'sulimha') AND e.kind <> 'opening';

\echo 'L1. LHC machine receivables (1250 / 1260 / 1270 / 1280) to the last LHC posted day: ledger vs takings (bills paid, and bills cancelled with a card refund) less machine refunds less settlements'
WITH lastp AS (SELECT max(day) AS d FROM posting_days WHERE book = 'lhc'),
m(mode, acct, machine) AS (VALUES ('card_nabil','1250','nabil_pos'), ('card_hbl','1260','hbl_pos'), ('nabil_qr','1270','qr'), ('card_sulimha_nabil','1280','sulimha_nabil_pos'), ('card_sulimha_hbl','1280','sulimha_hbl_pos')),
taken AS (SELECT m.acct, SUM(p.amount) AS n FROM order_payments p JOIN orders o ON o.id = p.order_id JOIN m ON m.mode = p.mode, lastp
  WHERE (o.payment_status = 'paid' OR EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id AND c.kind = 'cancel')) AND NOT o.is_nc
    AND ((COALESCE(o.paid_at AT TIME ZONE 'UTC', o.created_at)) AT TIME ZONE 'UTC' + interval '345 minutes')::date BETWEEN '2026-11-17' AND lastp.d GROUP BY 1
  UNION ALL SELECT m.acct, SUM(r.amount) FROM customer_receipts r JOIN m ON m.mode = r.mode, lastp WHERE r.status = 'active' AND r.receipt_date BETWEEN '2026-11-17' AND lastp.d GROUP BY 1
  UNION ALL SELECT m.acct, -SUM(c.amount) FROM card_refunds c JOIN m ON m.mode = c.mode, lastp WHERE c.method = 'machine' AND c.day <= lastp.d GROUP BY 1
  UNION ALL SELECT m.acct, -SUM(s.gross) FROM settlements s JOIN m ON m.machine = s.machine, lastp WHERE s.status = 'active' AND s.settled_on <= lastp.d GROUP BY 1),
led AS (SELECT l.account_code AS acct, SUM(l.debit - l.credit) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id, lastp WHERE e.book = 'lhc' AND e.entry_date <= lastp.d AND l.account_code IN ('1250','1260','1270','1280') GROUP BY 1)
SELECT a.acct, COALESCE((SELECT n FROM led WHERE led.acct = a.acct), 0) AS ledger, COALESCE((SELECT SUM(n) FROM taken t WHERE t.acct = a.acct), 0) AS independent
FROM (VALUES ('1250'), ('1260'), ('1270'), ('1280')) a(acct) ORDER BY 1;

\echo 'L2. G1 card refunds and their LHC entries'
SELECT c.id, c.day, c.kind, c.mode, c.method, c.bank_account, c.amount,
  (SELECT string_agg(l.account_code || CASE WHEN l.debit > 0 THEN ' Dr ' || l.debit ELSE ' Cr ' || l.credit END, '; ' ORDER BY l.line_no) FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id
    WHERE e.book = 'lhc' AND e.source_type = 'card_refund' AND e.source_id = c.id) AS lhc_entry
FROM card_refunds c ORDER BY c.id;

\echo 'L3. LHC: 4900 = credit notes + cash credits (D1) + card credits (G1); 1100 = the drawer at its last close'
SELECT (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = 'lhc' AND l.account_code = '4900') AS ledger_4900,
  (SELECT COALESCE(SUM(n.subtotal), 0) FROM credit_notes n WHERE n.status = 'active' AND n.kind <> 'reissue')
  + (SELECT COALESCE(SUM(m.amount), 0) FROM cash_movements m WHERE m.status = 'active' AND m.account_code = '4900')
  + (SELECT COALESCE(SUM(c.amount), 0) FROM card_refunds c WHERE c.kind = 'credit')
  - (SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = 'lhc' AND l.account_code = '2200' AND e.source_type IN ('cash_movement', 'card_refund') AND l.debit > 0) AS independent_before_vat;
SELECT d.day AS last_close, d.counted_closing AS drawer_counted,
  (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = 'lhc' AND l.account_code = '1100' AND e.entry_date <= d.day) AS ledger_1100
FROM cash_days d WHERE d.status = 'closed' ORDER BY d.day DESC LIMIT 1;

\echo 'S1. Sulimha: S2400 + S2410 against LHC''s receivable from Sulimha (1300 for Sulimha Durbar + 1280), as posted, at Sulimha''s last posted day'
WITH sp AS (SELECT max(day) AS d FROM posting_days WHERE book = 'sulimha'), sul AS (SELECT sulimha_customer_id AS id FROM hotel_settings WHERE id = 1)
SELECT sp.d AS sulimha_posted_to,
  -(SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id WHERE e.book = 'sulimha' AND l.account_code IN ('S2400','S2410') AND e.entry_date <= sp.d) AS sulimha_owes_lhc,
  (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id, sul WHERE e.book = 'lhc' AND e.entry_date <= sp.d AND ((l.account_code = '1300' AND l.customer_id = sul.id) OR l.account_code = '1280')) AS lhc_says
FROM sp;

\echo 'S2. Every LHC entry on Sulimha''s balance since Sulimha''s start has exactly one Sulimha mirror (or is a hand journal waiting)'
WITH sul AS (SELECT sulimha_customer_id AS id FROM hotel_settings WHERE id = 1), sp AS (SELECT max(day) AS d FROM posting_days WHERE book = 'sulimha')
SELECT e.source_type, count(*) AS lhc_entries,
  count(*) FILTER (WHERE (SELECT count(*) FROM journal_entries s WHERE s.book = 'sulimha' AND s.source_type = 'lhc_entry' AND s.source_id = e.id) = 1) AS mirrored_once,
  count(*) FILTER (WHERE (SELECT count(*) FROM journal_entries s WHERE s.book = 'sulimha' AND s.source_type = 'lhc_entry' AND s.source_id = e.id) > 1) AS mirrored_twice
FROM journal_entries e, sul, sp WHERE e.book = 'lhc' AND e.kind <> 'opening' AND e.entry_date BETWEEN (SELECT start_date FROM ledger_settings WHERE book = 'sulimha') AND sp.d
  AND EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id AND ((l.account_code = '1300' AND l.customer_id = sul.id) OR l.account_code = '1280')) GROUP BY 1 ORDER BY 1;

\echo 'S3. Sulimha cash box (S1100): opening + cash taken - cash refunded + cash count differences, vs the ledger'
WITH sp AS (SELECT max(day) AS d FROM posting_days WHERE book = 'sulimha'), st AS (SELECT start_date AS s FROM ledger_settings WHERE book = 'sulimha')
SELECT (SELECT SUM(l.debit - l.credit) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id, sp WHERE e.book = 'sulimha' AND l.account_code = 'S1100' AND e.entry_date <= sp.d) AS ledger_S1100,
  (SELECT COALESCE(SUM(debit - credit), 0) FROM opening_balance_lines WHERE book = 'sulimha' AND account_code = 'S1100')
  + (SELECT COALESCE(SUM(CASE WHEN p.kind = 'refund' THEN -p.amount ELSE p.amount END), 0) FROM hotel_payments p, sp, st WHERE p.mode = 'cash' AND p.status = 'active' AND p.day BETWEEN st.s AND sp.d)
  + (SELECT COALESCE(SUM(c.difference), 0) FROM hotel_cash_counts c, sp WHERE c.status = 'active' AND c.day <= sp.d) AS independent;

\echo 'S4. Sulimha devices (S1250 / S1260 / S1270 / S1275): hotel takings + café takings on its card machines - machine refunds - device settlements, vs the ledger'
WITH sp AS (SELECT max(day) AS d FROM posting_days WHERE book = 'sulimha'), st AS (SELECT start_date AS s FROM ledger_settings WHERE book = 'sulimha'),
dev(device, acct, cafe) AS (VALUES ('nabil_pos','S1250','card_sulimha_nabil'), ('hbl_pos','S1260','card_sulimha_hbl'), ('nabil_qr','S1270',NULL), ('hbl_qr','S1275',NULL))
SELECT dev.acct,
  (SELECT COALESCE(SUM(l.debit - l.credit), 0) FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id, sp WHERE e.book = 'sulimha' AND l.account_code = dev.acct AND e.entry_date <= sp.d) AS ledger,
  (SELECT COALESCE(SUM(debit - credit), 0) FROM opening_balance_lines WHERE book = 'sulimha' AND account_code = dev.acct)
  + (SELECT COALESCE(SUM(CASE WHEN p.kind = 'refund' THEN -p.amount ELSE p.amount END), 0) FROM hotel_payments p, sp, st WHERE p.mode = dev.device AND p.status = 'active' AND p.kind IN ('deposit','payment','refund') AND p.day BETWEEN st.s AND sp.d)
  + (SELECT COALESCE(SUM(p.amount), 0) FROM order_payments p JOIN orders o ON o.id = p.order_id, sp, st WHERE p.mode = dev.cafe AND (o.payment_status = 'paid' OR EXISTS (SELECT 1 FROM card_refunds c WHERE c.order_id = o.id AND c.kind = 'cancel'))
      AND ((COALESCE(o.paid_at AT TIME ZONE 'UTC', o.created_at)) AT TIME ZONE 'UTC' + interval '345 minutes')::date BETWEEN st.s AND sp.d)
  - (SELECT COALESCE(SUM(c.amount), 0) FROM card_refunds c, sp, st WHERE c.mode = dev.cafe AND c.method = 'machine' AND c.day BETWEEN st.s AND sp.d)
  - (SELECT COALESCE(SUM(d.gross), 0) FROM hotel_device_settlements d, sp WHERE d.device = dev.device AND d.status = 'active' AND d.received_day <= sp.d) AS independent
FROM dev ORDER BY 1;

\echo 'S5. Sulimha income and costs: room revenue less credit notes, commission, exchange difference, breakfast cost, vs the ledger'
WITH sp AS (SELECT max(day) AS d FROM posting_days WHERE book = 'sulimha'), st AS (SELECT start_date AS s FROM ledger_settings WHERE book = 'sulimha'),
led AS (SELECT l.account_code AS a, SUM(l.credit - l.debit) AS n FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id, sp WHERE e.book = 'sulimha' AND e.entry_date <= sp.d GROUP BY 1)
SELECT (SELECT n FROM led WHERE a = 'S4000') AS ledger_S4000_room_revenue,
  (SELECT COALESCE(SUM(il.net), 0) FROM hotel_invoice_lines il JOIN hotel_invoices i ON i.id = il.invoice_id, sp, st WHERE i.invoice_date BETWEEN st.s AND sp.d AND il.kind = 'night') AS invoiced_nights_net,
  (SELECT -n FROM led WHERE a = 'S4900') AS ledger_S4900_credit_notes, (SELECT COALESCE(SUM(n.net), 0) FROM hotel_credit_notes n, sp, st WHERE n.note_date BETWEEN st.s AND sp.d) AS credit_notes_net,
  (SELECT -n FROM led WHERE a = 'S6900') AS ledger_S6900_commission, (SELECT COALESCE(SUM(amount), 0) FROM hotel_commissions WHERE status <> 'void') AS commissions,
  (SELECT n FROM led WHERE a = 'S7200') AS ledger_S7200_fx, (SELECT COALESCE(SUM(fx_difference), 0) FROM hotel_platform_settlements WHERE status = 'active') - (SELECT COALESCE(SUM(paid_fx_difference), 0) FROM hotel_commissions WHERE status = 'paid') AS fx_documents,
  (SELECT -n FROM led WHERE a = 'S5100') AS ledger_S5100_breakfast_cost, (SELECT n FROM led WHERE a = 'S1320') AS ledger_S1320_accrued_after_reversal;

\echo 'S6. Sulimha accrual: the month-end entry and its reversal on the 1st'
SELECT e.entry_date, e.kind, e.narration, string_agg(l.account_code || CASE WHEN l.debit > 0 THEN ' Dr ' || l.debit ELSE ' Cr ' || l.credit END, '; ' ORDER BY l.line_no) AS lines
FROM journal_entries e JOIN journal_lines l ON l.entry_id = e.id WHERE e.book = 'sulimha' AND e.source_type = 'hotel_accrual' GROUP BY e.id ORDER BY e.id;

\echo 'S7. Numbering: SD-ST, SD-CP, SD-DS series gap-free'
SELECT 'SD-ST' AS series, count(*) AS n, min(settlement_no), max(settlement_no) FROM hotel_platform_settlements WHERE settlement_no IS NOT NULL
UNION ALL SELECT 'SD-CP', count(*), min(payment_no), max(payment_no) FROM hotel_commissions WHERE payment_no IS NOT NULL
UNION ALL SELECT 'SD-DS', count(*), min(settlement_no), max(settlement_no) FROM hotel_device_settlements WHERE settlement_no IS NOT NULL;
