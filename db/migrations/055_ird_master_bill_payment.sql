-- 055_ird_master_bill_payment.sql
-- Build 3 / A2, 2026-12-16: replaces the view ird_master_bill of migration 054 (CREATE OR REPLACE; 054 is not edited).
-- Same 22 columns in the same order and with the same types; only "Payment_Method" changes:
--   * A booking's deposits and payments are on the booking, never on one invoice (hotel_payments CHECK of migration 051:
--     invoice_id only when reservation_id is NULL; there is no allocation table). So a booking invoice's (and its credit
--     notes') Payment_Method is the modes paid on the booking, followed by " (paid on the booking)". A counter sale's
--     payments are its own, so it lists only them. "Credit" when nothing was paid, as before.
--   * The modes are listed once each, sorted under the C collation, so the invoice print (lib/hotelDocs.ts paymentMethod,
--     the same words and the same order) and this view always agree.
-- Idempotent (CREATE OR REPLACE). Run on the server AFTER a backup and after 054, BEFORE deploy.sh (root: feed it with <):
--   sudo -u postgres psql cafenexus -v ON_ERROR_STOP=1 < /mnt/e/lhc_cafe/db/migrations/055_ird_master_bill_payment.sql

BEGIN;

CREATE OR REPLACE VIEW ird_master_bill AS
WITH paid AS ( -- the money in on each invoice: a counter sale's own payments, else the booking's deposits and payments
  SELECT i.id AS invoice_id, i.reservation_id,
         (CASE p.mode
           WHEN 'cash' THEN 'Cash' WHEN 'nabil_pos' THEN 'Card (Nabil POS)' WHEN 'hbl_pos' THEN 'Card (HBL POS)'
           WHEN 'nabil_qr' THEN 'QR (Nabil)' WHEN 'hbl_qr' THEN 'QR (HBL)' WHEN 'bank_transfer' THEN 'Bank transfer'
           WHEN 'ota_collect' THEN 'OTA collect' WHEN 'agency_credit' THEN 'Agency credit' WHEN 'on_account' THEN 'On account'
           ELSE p.mode END) AS label,
         NULLIF(trim(p.reference), '') AS ref
    FROM hotel_invoices i
    JOIN hotel_payments p ON p.status = 'active' AND p.kind IN ('deposit', 'payment')
     AND (CASE WHEN i.reservation_id IS NULL THEN p.invoice_id = i.id ELSE p.reservation_id = i.reservation_id END)
), labels AS ( -- each mode once, sorted by code point (COLLATE "C" only in ORDER BY: the column keeps its type)
  SELECT invoice_id, string_agg(label, ', ' ORDER BY label COLLATE "C") AS modes
    FROM (SELECT DISTINCT invoice_id, label FROM paid) d GROUP BY invoice_id
), pay AS (
  SELECT p.invoice_id,
         l.modes || CASE WHEN bool_or(p.reservation_id IS NOT NULL) THEN ' (paid on the booking)' ELSE '' END AS modes,
         string_agg(DISTINCT p.ref, ', ') AS refs
    FROM paid p JOIN labels l ON l.invoice_id = p.invoice_id GROUP BY p.invoice_id, l.modes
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

COMMENT ON VIEW ird_master_bill IS 'IRD Schedule 5 materialised view of Sulimha Durbar''s bills and credit notes (migrations 054, 055). Read-only.';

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
