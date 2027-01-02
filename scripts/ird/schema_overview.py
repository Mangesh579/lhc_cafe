"""Builds docs/ird/schema-overview.md from the live schema (IRD pack, Part 2.2).

Input: a JSON dump of information_schema and pg_constraint, made read-only with psql (see docs/ird/README.md).
Usage: python scripts/ird/schema_overview.py <schema.json> <triggers.txt> <out.md> <migration> <pg version> [source]
triggers.txt (Build 6): one line per trigger, table|function|before|update|delete|truncate (t or f), from pg_trigger's tgtype.
A BEFORE UPDATE and DELETE trigger is the insert-only kind; row_history_write (056, 059) keeps the history (AFTER, so it never
refuses); no_truncate (057, 059) refuses TRUNCATE; hotel_reservation_no_delete refuses deleting a billed booking.
"""
import json, sys
from collections import defaultdict

PURPOSE = {
 # accounts and ledger
 "accounts": "Chart of accounts: code, name, type and normal side", "journal_entries": "Journal entry headers (insert-only): number, date, voucher type, source document",
 "journal_lines": "Journal entry lines (insert-only): account, debit, credit, customer, supplier or employee", "ledger_settings": "Ledger start date, lock days, opening status, VAT switch and VAT number, TDS base, abbreviated-invoice limit",
 "opening_balance_lines": "Opening balances per account and party, before confirmation", "opening_balance_log": "History of opening-balance changes and the confirmation",
 "posting_days": "Each posted day: status (posted or locked), totals, acknowledged problems", "day_reopens": "Every admin reopen of a locked day: who, when, why",
 "period_closes": "Month closes and reopens", "expense_account_map": "Expense category to ledger account, with the accountant's confirmation",
 "tax_rates": "VAT rate(s) with their confirmation", "tds_types": "TDS types and rates with their confirmation", "tax_payments": "VAT and TDS deposits made to the IRD",
 "report_settings": "Report header settings (business name, PAN, signature line)", "voucher_sequences": "Gap-free number series for vouchers (RV, CV, PV, JV, CN, DN, FI ...)",
 "invoice_sequences": "Gap-free invoice number series per fiscal year", "account_conversions": "Monthly-bill customers converted to invoices (step 5)", "account_conversion_invoices": "The invoices made by each conversion",
 "costing_settings": "Cost and margin settings for reports", "operating_profiles": "Operating cost profiles (gas, electricity per item)", "operating_resources": "Operating cost resources and unit costs", "operating_profile_usage": "Resource use per operating profile",
 # sales
 "orders": "Bills: table, status, totals, discount, VAT, invoice and tax-invoice numbers, paid date", "order_items": "Items on a bill with price and quantity; from 079 each paid line keeps its item discount, its share of the bill discount and its net",
 "order_discounts": "Every discount on a bill (079, insert-only for the app role): the item or the whole bill, Rs or %, the rupees, the reason, who and when; taken back by a reversing row", "order_payments": "Payment parts of a bill by mode (cash, QR, card machine, credit)",
 "payment_method_changes": "Every correction of how a paid bill was paid (086, insert-only for the app role): the payment, the old and the new method, the amount (never changed), the reason, who, when, the request number",
 "order_corrections": "Item removals and corrections on bills, with reason and user", "order_kot_cancellations": "Kitchen ticket cancellations, with reason and user", "order_requests": "Orders placed by guests from the table QR page, before staff accept",
 "bill_print_logs": "Every bill print and reprint (insert-only): copy number, reason, user", "cafe_tables": "Café tables and hotel rooms kept as tables, with QR codes", "table_sessions": "QR table sessions (a guest's phone at a table)",
 "table_requests": "Guest requests from a table (call waiter, bill)", "qr_session_customers": "Loyalty members signed in on a QR session", "cash_days": "Cash drawer days: opening, expected and counted cash",
 "cash_movements": "Cash in and out of the drawer (petty cash, deposits) with voucher numbers", "settlements": "Card and QR money reaching the bank, with the fee", "settlement_machines": "Card machines and QR accounts settled", "settlement_settings": "Card fee rates and settlement start date",
 "credit_notes": "Credit notes against sales invoices (gap-free CN numbers)", "credit_note_items": "Items and amounts on each credit note", "bestseller_cache": "Cached best-seller figures for the dashboard",
 # receivables and purchases
 "customer_receipts": "Receipts from customers (RV), with TDS withheld and certificate number", "receipt_allocations": "How each receipt is set against invoices", "credit_settings": "Default credit days and limit",
 "suppliers": "Suppliers with PAN and credit days", "purchase_bills": "Supplier bills: number, date, PAN or VAT bill, taxable, VAT, TDS; items added later to a bill are their own row linked to it (parent_bill_id, 076)", "purchase_bill_items": "Items on a purchase bill; a line replaced by a correction is kept, marked with the correction (replaced_by, 076)", "purchase_bill_corrections": "Every correction of a saved purchase bill or cash voucher and every addition of missing items (076): the bill as it was and as it became, the reason, who and when, the paper total (insert-only for the app role)",
 "supplier_payments": "Payments to suppliers (CV or PV)", "supplier_payment_allocations": "How each payment is set against bills", "debit_notes": "Debit notes (goods returned to a supplier)", "debit_note_items": "Items on a debit note", "debit_note_allocations": "Debit notes set against bills",
 "payables_settings": "Payables settings (default supplier credit days)", "accounting_choices": "The accountant's choices (074): retention years, cash voucher limit, VAT due day, the account for old bills recorded only, the days of the VAT reminder (080); a history, a change applies from its day (insert-only for the app role)", "expenses": "Expenses other than stock: category, bill, PAN or VAT bill, payment, TDS", "expense_changes": "History of every expense edit and void", "expense_attachments": "Receipt pictures attached to expenses",
 # stock and menu
 "inventory_items": "Ingredients: unit, stock, cost, minimum level, department", "inventory_logs": "Every stock movement (sale, purchase, waste, count, return)", "inventory_adjustment_requests": "Stock changes waiting for approval",
 "ingredient_suppliers": "Which supplier supplies each ingredient", "ingredient_price_history": "Ingredient cost changes over time", "ingredient_components": "Ingredients made from other ingredients (prepared items)",
 "recipes": "Ingredients and amounts per menu item", "menu_items": "Menu items: price, category, availability, retired", "menu_categories": "Menu categories, each Food or Beverage", "menu_changelogs": "History of menu changes",
 "waste_logs": "Waste entries with reason", "equipment_items": "Equipment register", "equipment_logs": "Equipment maintenance and status log",
 # loyalty
 "loyalty_customers": "Customers: members, hotel guests, credit customers, PAN, credit terms", "loyalty_point_logs": "Every change to a member's points", "loyalty_redemptions": "Rewards redeemed per level and cycle", "loyalty_email_verifications": "Email codes for loyalty sign-in",
 # people
 "users": "Logins: username, password hash, role, token version", "audit_log": "Who did what and when (insert-only): logins, prints, voids, settings, access changes",
 "access_bundles": "Named bundles of page permissions", "access_bundle_areas": "The areas and levels in each bundle", "access_bundle_versions": "Every saved version of a bundle", "role_bundles": "Which bundles each role has", "role_area_access": "Older per-role page access (before bundles)",
 "staff_shifts": "Staff members and shifts", "attendance_punches": "Attendance punches in and out", "attendance_comments": "Comments on attendance",
 "employees": "Employees for payroll", "salary_structures": "Salary structure per employee", "payroll_rules": "Payroll rules (SSF, gratuity, festival, caps) with confirmation", "income_tax_slabs": "Salary tax slabs per year",
 "payroll_runs": "Monthly payroll runs: draft, approved, posted", "payslips": "Payslips per employee and month", "salary_payments": "Salary payments", "staff_advances": "Staff advances and their recovery",
 # added for the SulimhaDesk pack (migrations 039 to 053)
 "account_change_requests": "Requests to move a ledger account, decided once by the admin or accountant", "card_refunds": "Card and QR refunds on cancelled or credited bills (insert-only)",
 "event_claims": "Events reward claims: the member, the post, the checks, the reward given or voided", "event_claim_entries": "The links of one events claim, per platform",
 "event_rewards": "Events reward levels (views or likes needed, free item)", "event_settings": "Events reward rules and how-to steps shown on the QR page",
 "hotel_cash_counts": "Sulimha cash box counts per day (only a void may change)", "sulimha_paper_invoices": "Sulimha tax invoices and credit notes written on paper before the go-live date, with how each was paid (084) (only a void may change; 069)", "sulimha_purchase_bills": "Sulimha purchase bills, imports (customs notice) and debit notes for its VAT books, with the claim month (only a void may change; 070); a corrected bill names the voided bill it replaces (082)", "sulimha_purchase_lines": "Lines of each Sulimha purchase bill: description, quantity and unit, goods / services / capital / exempt / not claimable, value and VAT (insert-only; 070)", "sulimha_vat_filings": "Sulimha VAT returns filed on IRD's portal: day, acknowledgement, amount paid, the frozen figures (070) with the totals by kind and rate (080); only a void may change, once, with who, when and why; a corrected record is a new row linked to the voided one (080); a late return's late fee, interest and penalty as the IRD portal showed them, the day paid, the payment reference, a note (075) and the account it was paid from (080); nothing posts", "sulimha_vat_checklist": "IRD circular checklist per month: sales book and purchase book uploaded, with the day (insert-only; 070)", "hotel_commissions": "OTA and agency commission lines: open, paid or void",
 "hotel_device_settlements": "Sulimha card machine and QR settlements (SD-ST-; only a void may change)", "hotel_import_batches": "Bookings imported from the old booking sheet",
 "hotel_import_mappings": "How sheet texts map to rooms and channels in the import", "hotel_platform_settlements": "Money received from an OTA or agency (only a void may change)",
 "hotel_platform_settlement_lines": "The bookings each platform settlement covers (insert-only)", "hotel_service_requests": "Guest requests from a room (items, cleaning) and what they became",
 "ledger_books": "The two books in one ledger: LHC and Sulimha Durbar", "loyalty_rewards": "Loyalty reward levels and the points they need",
 "purchase_bill_requests": "Purchase bills entered by staff, waiting for approval", "stock_counts": "Stock counts with the difference and its approval",
 # school
 "courses": "Barista courses with VAT treatment", "course_batches": "Course batches and dates", "course_charges": "Extra course charges", "enrolments": "Students enrolled in batches",
 "fee_invoices": "Course fee invoices (FI)", "fee_invoice_lines": "Lines on fee invoices", "fee_schedule": "Instalment due dates", "fee_allocations": "Receipts set against fee invoices", "fee_credit_notes": "Fee credit notes on withdrawal (FC)", "fee_refunds": "Fee refunds (RF)",
 # hotel
 "hotel_settings": "Sulimha Durbar's name, PAN, address, times, VAT switch, calendar alert emails", "hotel_rooms": "Hotel rooms", "hotel_room_types": "Room types", "hotel_rates": "Room rates per type, season and channel", "hotel_seasons": "Rate seasons",
 "hotel_channels": "Booking channels (direct, walk-in, platforms, agencies)", "hotel_channel_room_map": "Channel room codes", "hotel_charge_items": "Extra charge items (laundry, extra bed)",
 "hotel_reservations": "Bookings: guest, room, dates, channel, status, source", "hotel_room_nights": "One row per booked room night (no double booking)", "hotel_reservation_events": "History of each booking (insert-only)",
 "hotel_room_blocks": "Rooms blocked (maintenance, platform holds)", "hotel_room_status_log": "Housekeeping status changes (insert-only)", "hotel_folio_lines": "Charges on a guest's folio (insert-only)",
 "hotel_payments": "Hotel deposits and payments (only a void flag may change)", "hotel_invoices": "Sulimha invoices (SD-, before its VAT date) and tax invoices (SD-TI-); insert-only", "hotel_invoice_lines": "Invoice lines (insert-only)",
 "hotel_credit_notes": "Hotel credit notes (insert-only, SD-CN- series)", "hotel_credit_note_lines": "Credit note lines (insert-only)", "hotel_print_log": "Every hotel document print and reprint (insert-only)",
 "hotel_ical_exports": "Secret calendar export links (token hash only)", "hotel_ical_feeds": "Calendar import links per room and platform", "hotel_ical_events": "Events read from platform calendars", "hotel_ical_conflicts": "Double bookings found by calendar sync",
 "row_history": "The old and new row of every update and delete on the tracked tables, with who and when (insert-only; 056)",
 "ird_logins": "The IRD officer login's optional last day and who set it (060)",
 # 061 to 067 (not tax records: docs/ird/non-tax-tables.json)
 "access_bundle_actions": "The actions ticked per page in each bundle (062; access settings, not a tax record)",
 "accountant_questions": "Questions for the accountant in English and Nepali (081): why, the kinds of answer, the day needed, the next sheet, status and answer; retired, never deleted; not a tax record",
 "help_tickets": "Questions staff ask the admin with Ask admin (077): who, role, page, text, status, the answer; closed, never deleted; not a tax record", "help_ticket_events": "History of every question, answer, answer change and close (077, insert-only for the app role)", "activity_log": "How people used the app, one plain line per change (insert-only; 063; not a tax record)",
 "roles": "The café's own role names, switched on or off (066; access settings, not a tax record)",
 "stock_count_settings": "Stock count cycle and gap days per department (064)",
 "reprint_requests": "Every step of a request to reprint a bill (085, insert-only for the app role): asked with its reason, approved with its hours and prints, rejected, cancelled, printed with the copy number; not a tax record, the copies are in the print logs",
 "action_requests": "The number of each money form already saved, with its first answer, so the same request sent twice counts once (083); cleared after 30 days; technical, not a tax record",
 "fx_rates": "USD rates from Nepal Rastra Bank or entered with a reason", "room_stays": "Room stays charged from the café (older stay model)", "stay_events": "History of each stay (insert-only)",
}

def kind(trigs):
    # trigger function names say what they allow: *_void_only lets a void flag change, *_guard lets a status move forward only
    if any('void_only' in f for f in trigs): return 'void flag only'
    if any(f.endswith('_guard') for f in trigs): return 'status only'
    return 'yes'

def main():
    data = json.load(open(sys.argv[1], encoding="utf-8"))
    insert_only, guards = defaultdict(list), defaultdict(list)
    for line in open(sys.argv[2], encoding="utf-8"):
        p = line.strip().split("|")
        if len(p) < 6: continue
        if p[2] == "t" and p[3] == "t" and p[4] == "t": insert_only[p[0]].append(p[1])
        if p[1] == "row_history_write": guards[p[0]].append("history kept")
        if p[1] == "no_truncate": guards[p[0]].append("TRUNCATE refused")
        if p[1] == "hotel_reservation_no_delete": guards[p[0]].append("a billed booking is never deleted")
    def protection(t):
        return "; ".join(([kind(insert_only[t])] if t in insert_only else []) + guards[t])
    cols = defaultdict(list)
    for c in data["cols"]: cols[c["t"]].append(c)
    pk, fk, uq = defaultdict(list), defaultdict(list), defaultdict(list)
    for c in data["cons"] or []:
        {"p": pk, "f": fk, "u": uq}[c["type"]][c["t"]].append(c["def"])
    for i in data["idx"] or []: uq[i["t"]].append(i["def"].split(" USING ")[1] if " USING " in i["def"] else i["def"])
    out = [f"# SulimhaDesk database: table list", "",
           f"Generated from {sys.argv[6] if len(sys.argv) > 6 else 'a test copy of the production schema'} (all migrations to {sys.argv[4]}), PostgreSQL {sys.argv[5]}. {len(cols)} tables.",
           "Database protection: 'yes' (insert-only) tables refuse UPDATE and DELETE in the database itself (a trigger), whatever the application does; 'void flag only' and 'status only' tables allow just that change. 'history kept': every UPDATE and DELETE writes the old and new row to row_history, with the user and the time; nothing is refused. 'TRUNCATE refused': a trigger refuses TRUNCATE, for every user. A superuser or the table's owner can still switch triggers off; the API is meant to connect as its own role, which owns nothing (docs/ird/db-role.md).", "",
           "| Table | Purpose | Database protection |", "|---|---|---|"]
    for t in sorted(cols):
        mark = protection(t)
        out.append(f"| [{t}](#{t}) | {PURPOSE.get(t, '(no description)')} | {mark} |")
    for t in sorted(cols):
        out += ["", f"## {t}", "", PURPOSE.get(t, "(no description)") + ("  **" + {"yes": "Insert-only", "void flag only": "Only the void flag may change", "status only": "Only its status may change, one way"}[kind(insert_only[t])] + "** (trigger function " + ", ".join(sorted(set(insert_only[t]))) + ")." if t in insert_only else "") + (" " + "; ".join(guards[t]).capitalize() + "." if guards[t] else ""), ""]
        if pk[t]: out.append("Primary key: " + "; ".join(x.replace("PRIMARY KEY ", "") for x in pk[t]))
        if fk[t]: out.append("Foreign keys: " + "; ".join(x.replace("FOREIGN KEY ", "") for x in fk[t]))
        if uq[t]: out.append("Unique: " + "; ".join(x.replace("UNIQUE ", "") for x in uq[t]))
        out += ["", "| Column | Type | Null | Default |", "|---|---|---|---|"]
        for c in cols[t]:
            d = (c["def"] or "").replace("|", "/")
            out.append(f"| {c['c']} | {c['type']} | {'yes' if c['null'] == 'YES' else 'no'} | {d[:60]} |")
    missing = [t for t in cols if t not in PURPOSE]
    open(sys.argv[3], "w", encoding="utf-8").write("\n".join(out) + "\n")
    print(f"{len(cols)} tables, {sum(len(v) for v in cols.values())} columns, insert-only: {sorted(insert_only)}; no purpose: {missing}")

main()
