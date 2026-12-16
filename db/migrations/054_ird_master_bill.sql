-- 054_ird_master_bill.sql
-- IRD Electronic Billing Procedure 2074, Schedule 5 (the materialised view of bills), Build 2 / B3, 2026-12-16.
-- A read-only VIEW, ird_master_bill: one row per Sulimha Durbar hotel invoice (booking invoices and counter sales) and one
-- row per credit note (its own row, with the invoice it belongs to). The 20 Schedule 5 attributes, in Schedule 5's order
-- and with its names, then two extra columns ("Document", "Against invoice").
-- No new table, no change to any table, nothing written. Everything is derived from hotel_invoices, hotel_invoice_lines,
-- hotel_credit_notes, hotel_credit_note_lines, hotel_print_log and hotel_payments.
--   * "Fiscal Year" is the Nepali fiscal year in the bill number (2083/84). "Bill_Date" is the AD date; the screen, PDF and
--     Excel show the BS date beside it (the BS calendar lives in the app, not in SQL).
--   * Amounts: Amount = taxable value before discount, Discount = the discount lines, Taxable_Amount = Amount - Discount on a
--     tax invoice (0 on an invoice issued before Sulimha's VAT date: those sales are not taxable), Tax_Amount = VAT,
--     Total_Amount = the bill total. A credit note's row has the amounts it credits (positive; "Document" says Credit note).
--   * "Printed_Time" and "Printed_by" are the first print (the original); "Printed_Time" is Nepal time.
--   * "Payment_Method" is the modes paid (on the booking, or on the counter sale), or "Credit" when nothing was paid.
--   * Columns with no source yet return honest values, never invented data:
--       "Sync with IRD" 'Not sent' and "Is_realtime" false until the CBMS sync (B7) fills them;
--       "VAT_Refund_Amount" 0 until Schedule 8 (B8, VAT refund on electronic payments) fills it;
--       "Transaction Id" the payment references when there are any (card or QR slips, bank transfers), else NULL, until B8.
-- Access: the view belongs to the owner of hotel_invoices (the role the API uses), so it reads with that role's rights and
-- anyone given SELECT on the view sees only the view. SELECT is granted to ird_readonly if that role exists (the IRD
-- read-only access planned in Part 1 section 5); run this file again after creating the role.
-- Idempotent (CREATE OR REPLACE). Run on the server AFTER a backup, BEFORE deploy.sh (root: feed the file with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/054_ird_master_bill.sql

BEGIN;

CREATE OR REPLACE VIEW ird_master_bill AS
WITH pay AS ( -- the money in on each invoice: a counter sale's own payments, else the booking's deposits and payments
  SELECT i.id AS invoice_id,
         string_agg(DISTINCT CASE p.mode
           WHEN 'cash' THEN 'Cash' WHEN 'nabil_pos' THEN 'Card (Nabil POS)' WHEN 'hbl_pos' THEN 'Card (HBL POS)'
           WHEN 'nabil_qr' THEN 'QR (Nabil)' WHEN 'hbl_qr' THEN 'QR (HBL)' WHEN 'bank_transfer' THEN 'Bank transfer'
           WHEN 'ota_collect' THEN 'OTA collect' WHEN 'agency_credit' THEN 'Agency credit' WHEN 'on_account' THEN 'On account'
           ELSE p.mode END, ', ') AS modes,
         string_agg(DISTINCT NULLIF(trim(p.reference), ''), ', ') AS refs
    FROM hotel_invoices i
    JOIN hotel_payments p ON p.status = 'active' AND p.kind IN ('deposit', 'payment')
     AND (CASE WHEN i.reservation_id IS NULL THEN p.invoice_id = i.id ELSE p.reservation_id = i.reservation_id END)
   GROUP BY i.id
), firstprint AS (
  SELECT DISTINCT ON (doc_type, doc_id) doc_type, doc_id, printed_by, printed_at
    FROM hotel_print_log WHERE copy_no = 0 ORDER BY doc_type, doc_id, id
), inv AS (
  SELECT i.*,
         COALESCE((SELECT SUM(l.net) FROM hotel_invoice_lines l WHERE l.invoice_id = i.id AND l.amount > 0), 0) AS gross,
         COALESCE((SELECT -SUM(l.net) FROM hotel_invoice_lines l WHERE l.invoice_id = i.id AND l.amount < 0), 0) AS discount,
         COALESCE((SELECT SUM(n.total) FROM hotel_credit_notes n WHERE n.invoice_id = i.id), 0) AS credited
    FROM hotel_invoices i
)
SELECT substring(i.invoice_no FROM '[0-9]{4}/[0-9]{2}')                       AS "Fiscal Year",
       i.invoice_no                                                         AS "Bill_no",
       i.buyer_name                                                         AS "Customer_name",
       i.buyer_pan                                                          AS "Customer_Pan",
       i.invoice_date                                                       AS "Bill_Date",
       i.gross::numeric(12,2)                                               AS "Amount",
       i.discount::numeric(12,2)                                            AS "Discount",
       (CASE WHEN i.kind = 'tax_invoice' THEN i.net ELSE 0 END)::numeric(12,2) AS "Taxable_Amount",
       i.vat                                                                AS "Tax_Amount",
       i.total                                                              AS "Total_Amount",
       'Not sent'::text                                                     AS "Sync with IRD",     -- CBMS (B7) fills it
       (fp.doc_id IS NOT NULL)                                              AS "IS_Bill_Printed",
       (i.credited < i.total - 0.005)                                       AS "Is_bill_Active",    -- false: credited in full
       ((fp.printed_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kathmandu')   AS "Printed_Time",
       i.created_by                                                         AS "Entered_By",
       fp.printed_by                                                        AS "Printed_by",
       false                                                                AS "Is_realtime",       -- CBMS (B7) fills it
       COALESCE(p.modes, 'Credit')                                          AS "Payment_Method",
       0::numeric(12,2)                                                     AS "VAT_Refund_Amount", -- Schedule 8 (B8) fills it
       p.refs                                                               AS "Transaction Id",    -- payment references; B8
       (CASE WHEN i.kind = 'tax_invoice' THEN 'Tax invoice' ELSE 'Invoice' END)::text AS "Document",
       NULL::text                                                           AS "Against invoice"
  FROM inv i
  LEFT JOIN firstprint fp ON fp.doc_type = 'invoice' AND fp.doc_id = i.id
  LEFT JOIN pay p ON p.invoice_id = i.id
UNION ALL
SELECT substring(n.note_no FROM '[0-9]{4}/[0-9]{2}'),
       n.note_no,
       i.buyer_name,
       i.buyer_pan,
       n.note_date,
       COALESCE((SELECT SUM(c.net) FROM hotel_credit_note_lines c WHERE c.note_id = n.id AND c.amount > 0), 0)::numeric(12,2),
       COALESCE((SELECT -SUM(c.net) FROM hotel_credit_note_lines c WHERE c.note_id = n.id AND c.amount < 0), 0)::numeric(12,2),
       (CASE WHEN i.kind = 'tax_invoice' THEN n.net ELSE 0 END)::numeric(12,2),
       n.vat,
       n.total,
       'Not sent'::text,
       (fp.doc_id IS NOT NULL),
       true,                                                                -- a credit note is never voided
       ((fp.printed_at AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kathmandu'),
       n.created_by,
       fp.printed_by,
       false,
       COALESCE(p.modes, 'Credit'),
       0::numeric(12,2),
       p.refs,
       'Credit note'::text,
       i.invoice_no
  FROM hotel_credit_notes n
  JOIN hotel_invoices i ON i.id = n.invoice_id
  LEFT JOIN firstprint fp ON fp.doc_type = 'credit_note' AND fp.doc_id = n.id
  LEFT JOIN pay p ON p.invoice_id = i.id;

COMMENT ON VIEW ird_master_bill IS 'IRD Schedule 5 materialised view of Sulimha Durbar''s bills and credit notes (migration 054). Read-only.';

DO $$
DECLARE owner_role text := (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'hotel_invoices');
BEGIN
  EXECUTE format('ALTER VIEW ird_master_bill OWNER TO %I', owner_role);
  REVOKE ALL ON ird_master_bill FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ird_readonly') THEN
    EXECUTE 'GRANT SELECT ON ird_master_bill TO ird_readonly';
  END IF;
END $$;

COMMIT;
