# Cafe Nexus database: table list

Generated from the live schema (all migrations to 038), PostgreSQL 18.4 (local copy; server version to fill). 128 tables.
Insert-only tables refuse UPDATE and DELETE in the database itself (a trigger), whatever the application does.

| Table | Purpose | Insert-only |
|---|---|---|
| [access_bundle_areas](#access_bundle_areas) | The areas and levels in each bundle |  |
| [access_bundle_versions](#access_bundle_versions) | Every saved version of a bundle |  |
| [access_bundles](#access_bundles) | Named bundles of page permissions |  |
| [account_conversion_invoices](#account_conversion_invoices) | The invoices made by each conversion |  |
| [account_conversions](#account_conversions) | Monthly-bill customers converted to invoices (step 5) |  |
| [accounts](#accounts) | Chart of accounts: code, name, type and normal side |  |
| [attendance_comments](#attendance_comments) | Comments on attendance |  |
| [attendance_punches](#attendance_punches) | Attendance punches in and out |  |
| [audit_log](#audit_log) | Who did what and when (insert-only): logins, prints, voids, settings, access changes | yes |
| [bestseller_cache](#bestseller_cache) | Cached best-seller figures for the dashboard |  |
| [bill_print_logs](#bill_print_logs) | Every bill print and reprint (insert-only): copy number, reason, user | yes |
| [cafe_tables](#cafe_tables) | Café tables and hotel rooms kept as tables, with QR codes |  |
| [cash_days](#cash_days) | Cash drawer days: opening, expected and counted cash |  |
| [cash_movements](#cash_movements) | Cash in and out of the drawer (petty cash, deposits) with voucher numbers |  |
| [costing_settings](#costing_settings) | Cost and margin settings for reports |  |
| [course_batches](#course_batches) | Course batches and dates |  |
| [course_charges](#course_charges) | Extra course charges |  |
| [courses](#courses) | Barista courses with VAT treatment |  |
| [credit_note_items](#credit_note_items) | Items and amounts on each credit note |  |
| [credit_notes](#credit_notes) | Credit notes against sales invoices (gap-free CN numbers) |  |
| [credit_settings](#credit_settings) | Default credit days and limit |  |
| [customer_receipts](#customer_receipts) | Receipts from customers (RV), with TDS withheld and certificate number |  |
| [day_reopens](#day_reopens) | Every admin reopen of a locked day: who, when, why |  |
| [debit_note_allocations](#debit_note_allocations) | Debit notes set against bills |  |
| [debit_note_items](#debit_note_items) | Items on a debit note |  |
| [debit_notes](#debit_notes) | Debit notes (goods returned to a supplier) |  |
| [employees](#employees) | Employees for payroll |  |
| [enrolments](#enrolments) | Students enrolled in batches |  |
| [equipment_items](#equipment_items) | Equipment register |  |
| [equipment_logs](#equipment_logs) | Equipment maintenance and status log |  |
| [expense_account_map](#expense_account_map) | Expense category to ledger account, with the accountant's confirmation |  |
| [expense_attachments](#expense_attachments) | Receipt pictures attached to expenses |  |
| [expense_changes](#expense_changes) | History of every expense edit and void |  |
| [expenses](#expenses) | Expenses other than stock: category, bill, PAN or VAT bill, payment, TDS |  |
| [fee_allocations](#fee_allocations) | Receipts set against fee invoices |  |
| [fee_credit_notes](#fee_credit_notes) | Fee credit notes on withdrawal (FC) |  |
| [fee_invoice_lines](#fee_invoice_lines) | Lines on fee invoices |  |
| [fee_invoices](#fee_invoices) | Course fee invoices (FI) |  |
| [fee_refunds](#fee_refunds) | Fee refunds (RF) |  |
| [fee_schedule](#fee_schedule) | Instalment due dates |  |
| [fx_rates](#fx_rates) | USD rates from Nepal Rastra Bank or entered with a reason |  |
| [hotel_channel_room_map](#hotel_channel_room_map) | Channel room codes |  |
| [hotel_channels](#hotel_channels) | Booking channels (direct, walk-in, platforms, agencies) |  |
| [hotel_charge_items](#hotel_charge_items) | Extra charge items (laundry, extra bed) |  |
| [hotel_credit_note_lines](#hotel_credit_note_lines) | Credit note lines (insert-only) | yes |
| [hotel_credit_notes](#hotel_credit_notes) | Hotel credit notes (insert-only, SD-CN- series) | yes |
| [hotel_folio_lines](#hotel_folio_lines) | Charges on a guest's folio (insert-only) | yes |
| [hotel_ical_conflicts](#hotel_ical_conflicts) | Double bookings found by calendar sync |  |
| [hotel_ical_events](#hotel_ical_events) | Events read from platform calendars |  |
| [hotel_ical_exports](#hotel_ical_exports) | Secret calendar export links (token hash only) |  |
| [hotel_ical_feeds](#hotel_ical_feeds) | Calendar import links per room and platform |  |
| [hotel_invoice_lines](#hotel_invoice_lines) | Invoice lines (insert-only) | yes |
| [hotel_invoices](#hotel_invoices) | Sulimha tax and abbreviated invoices (insert-only, SD- series) | yes |
| [hotel_payments](#hotel_payments) | Hotel deposits and payments (only a void flag may change) | void flag only |
| [hotel_print_log](#hotel_print_log) | Every hotel document print and reprint (insert-only) | yes |
| [hotel_rates](#hotel_rates) | Room rates per type, season and channel |  |
| [hotel_reservation_events](#hotel_reservation_events) | History of each booking (insert-only) | yes |
| [hotel_reservations](#hotel_reservations) | Bookings: guest, room, dates, channel, status, source |  |
| [hotel_room_blocks](#hotel_room_blocks) | Rooms blocked (maintenance, platform holds) |  |
| [hotel_room_nights](#hotel_room_nights) | One row per booked room night (no double booking) |  |
| [hotel_room_status_log](#hotel_room_status_log) | Housekeeping status changes (insert-only) | yes |
| [hotel_room_types](#hotel_room_types) | Room types |  |
| [hotel_rooms](#hotel_rooms) | Hotel rooms |  |
| [hotel_seasons](#hotel_seasons) | Rate seasons |  |
| [hotel_settings](#hotel_settings) | Sulimha Durbar's name, PAN, address, times, VAT switch, calendar alert emails |  |
| [income_tax_slabs](#income_tax_slabs) | Salary tax slabs per year |  |
| [ingredient_components](#ingredient_components) | Ingredients made from other ingredients (prepared items) |  |
| [ingredient_price_history](#ingredient_price_history) | Ingredient cost changes over time |  |
| [ingredient_suppliers](#ingredient_suppliers) | Which supplier supplies each ingredient |  |
| [inventory_adjustment_requests](#inventory_adjustment_requests) | Stock changes waiting for approval |  |
| [inventory_items](#inventory_items) | Ingredients: unit, stock, cost, minimum level, department |  |
| [inventory_logs](#inventory_logs) | Every stock movement (sale, purchase, waste, count, return) |  |
| [invoice_sequences](#invoice_sequences) | Gap-free invoice number series per fiscal year |  |
| [journal_entries](#journal_entries) | Journal entry headers (insert-only): number, date, voucher type, source document | yes |
| [journal_lines](#journal_lines) | Journal entry lines (insert-only): account, debit, credit, customer, supplier or employee | yes |
| [ledger_settings](#ledger_settings) | Ledger start date, lock days, opening status, VAT switch and VAT number, TDS base, abbreviated-invoice limit |  |
| [loyalty_customers](#loyalty_customers) | Customers: members, hotel guests, credit customers, PAN, credit terms |  |
| [loyalty_email_verifications](#loyalty_email_verifications) | Email codes for loyalty sign-in |  |
| [loyalty_point_logs](#loyalty_point_logs) | Every change to a member's points |  |
| [loyalty_redemptions](#loyalty_redemptions) | Rewards redeemed per level and cycle |  |
| [menu_categories](#menu_categories) | Menu categories, each Food or Beverage |  |
| [menu_changelogs](#menu_changelogs) | History of menu changes |  |
| [menu_items](#menu_items) | Menu items: price, category, availability, retired |  |
| [opening_balance_lines](#opening_balance_lines) | Opening balances per account and party, before confirmation |  |
| [opening_balance_log](#opening_balance_log) | History of opening-balance changes and the confirmation |  |
| [operating_profile_usage](#operating_profile_usage) | Resource use per operating profile |  |
| [operating_profiles](#operating_profiles) | Operating cost profiles (gas, electricity per item) |  |
| [operating_resources](#operating_resources) | Operating cost resources and unit costs |  |
| [order_corrections](#order_corrections) | Item removals and corrections on bills, with reason and user |  |
| [order_items](#order_items) | Items on a bill with price and quantity |  |
| [order_kot_cancellations](#order_kot_cancellations) | Kitchen ticket cancellations, with reason and user |  |
| [order_payments](#order_payments) | Payment parts of a bill by mode (cash, QR, card machine, credit) |  |
| [order_requests](#order_requests) | Orders placed by guests from the table QR page, before staff accept |  |
| [orders](#orders) | Bills: table, status, totals, discount, VAT, invoice and tax-invoice numbers, paid date |  |
| [payables_settings](#payables_settings) | Payables settings (default supplier credit days) |  |
| [payroll_rules](#payroll_rules) | Payroll rules (SSF, gratuity, festival, caps) with confirmation |  |
| [payroll_runs](#payroll_runs) | Monthly payroll runs: draft, approved, posted |  |
| [payslips](#payslips) | Payslips per employee and month |  |
| [period_closes](#period_closes) | Month closes and reopens |  |
| [posting_days](#posting_days) | Each posted day: status (posted or locked), totals, acknowledged problems |  |
| [purchase_bill_items](#purchase_bill_items) | Items on a purchase bill |  |
| [purchase_bills](#purchase_bills) | Supplier bills: number, date, PAN or VAT bill, taxable, VAT, TDS |  |
| [qr_session_customers](#qr_session_customers) | Loyalty members signed in on a QR session |  |
| [receipt_allocations](#receipt_allocations) | How each receipt is set against invoices |  |
| [recipes](#recipes) | Ingredients and amounts per menu item |  |
| [report_settings](#report_settings) | Report header settings (business name, PAN, signature line) |  |
| [role_area_access](#role_area_access) | Older per-role page access (before bundles) |  |
| [role_bundles](#role_bundles) | Which bundles each role has |  |
| [room_stays](#room_stays) | Room stays charged from the café (older stay model) |  |
| [salary_payments](#salary_payments) | Salary payments |  |
| [salary_structures](#salary_structures) | Salary structure per employee |  |
| [settlement_machines](#settlement_machines) | Card machines and QR accounts settled |  |
| [settlement_settings](#settlement_settings) | Card fee rates and settlement start date |  |
| [settlements](#settlements) | Card and QR money reaching the bank, with the fee |  |
| [staff_advances](#staff_advances) | Staff advances and their recovery |  |
| [staff_shifts](#staff_shifts) | Staff members and shifts |  |
| [stay_events](#stay_events) | History of each stay (insert-only) | yes |
| [supplier_payment_allocations](#supplier_payment_allocations) | How each payment is set against bills |  |
| [supplier_payments](#supplier_payments) | Payments to suppliers (CV or PV) |  |
| [suppliers](#suppliers) | Suppliers with PAN and credit days |  |
| [table_requests](#table_requests) | Guest requests from a table (call waiter, bill) |  |
| [table_sessions](#table_sessions) | QR table sessions (a guest's phone at a table) |  |
| [tax_payments](#tax_payments) | VAT and TDS deposits made to the IRD |  |
| [tax_rates](#tax_rates) | VAT rate(s) with their confirmation |  |
| [tds_types](#tds_types) | TDS types and rates with their confirmation |  |
| [users](#users) | Logins: username, password hash, role, token version |  |
| [voucher_sequences](#voucher_sequences) | Gap-free number series for vouchers (RV, CV, PV, JV, CN, DN, FI ...) |  |
| [waste_logs](#waste_logs) | Waste entries with reason |  |

## access_bundle_areas

The areas and levels in each bundle

Primary key: (bundle_id, area)
Foreign keys: (bundle_id) REFERENCES access_bundles(id) ON DELETE CASCADE

| Column | Type | Null | Default |
|---|---|---|---|
| bundle_id | integer | no |  |
| area | text | no |  |
| level | text | no |  |

## access_bundle_versions

Every saved version of a bundle

Primary key: (id)
Foreign keys: (bundle_id) REFERENCES access_bundles(id) ON DELETE CASCADE
Unique: btree (bundle_id, version)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('access_bundle_versions_id_seq'::regclass) |
| bundle_id | integer | no |  |
| version | integer | no |  |
| name | text | no |  |
| description | text | yes |  |
| areas | jsonb | no |  |
| saved_by | text | no |  |
| saved_at | timestamp with time zone | no | now() |

## access_bundles

Named bundles of page permissions

Primary key: (id)
Unique: btree (name); btree (builtin_key)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('access_bundles_id_seq'::regclass) |
| builtin_key | text | yes |  |
| name | text | no |  |
| description | text | yes |  |
| based_on | text | yes |  |
| based_on_hash | text | yes |  |
| version | integer | no | 1 |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |
| updated_by | text | yes |  |
| updated_at | timestamp with time zone | yes |  |

## account_conversion_invoices

The invoices made by each conversion

Primary key: (id)
Unique: btree (new_order_id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('account_conversion_invoices_id_seq'::regclass) |
| conversion_id | integer | no |  |
| new_order_id | integer | no |  |
| invoice_number | text | no |  |
| visit_day | date | no |  |
| table_label | text | no |  |
| kot_numbers | text | no |  |
| subtotal | numeric | no |  |
| discount_share | numeric | no |  |
| total | numeric | no |  |

## account_conversions

Monthly-bill customers converted to invoices (step 5)

Primary key: (id)
Unique: btree (old_order_id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('account_conversions_id_seq'::regclass) |
| old_order_id | integer | no |  |
| customer_id | integer | no |  |
| bill_total | numeric | no |  |
| items_subtotal | numeric | no |  |
| discount | numeric | no |  |
| invoices_total | numeric | no |  |
| invoice_count | integer | no |  |
| balance_before | numeric | no |  |
| balance_after | numeric | no |  |
| fingerprint | text | no |  |
| checks | jsonb | yes |  |
| converted_by | text | no |  |
| converted_at | timestamp with time zone | no | now() |

## accounts

Chart of accounts: code, name, type and normal side

Primary key: (code)

| Column | Type | Null | Default |
|---|---|---|---|
| code | text | no |  |
| name | text | no |  |
| type | text | no |  |
| normal_side | text | no |  |
| parent_code | text | yes |  |
| is_header | boolean | no | false |
| is_postable | boolean | no | true |
| active | boolean | no | true |
| sort_order | integer | no | 0 |
| created_by | text | yes |  |
| created_at | timestamp without time zone | no | now() |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |

## attendance_comments

Comments on attendance

Primary key: (id)
Foreign keys: (user_id) REFERENCES users(id) ON DELETE CASCADE; (user_id) REFERENCES users(id) ON DELETE CASCADE
Unique: (user_id, comment_date); (user_id, comment_date); btree (user_id, comment_date); btree (user_id, comment_date)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('attendance_comments_id_seq'::regclass) |
| user_id | integer | no |  |
| comment_date | date | no |  |
| comment | text | no |  |
| created_at | timestamp without time zone | no | now() |

## attendance_punches

Attendance punches in and out

Primary key: (id)
Foreign keys: (user_id) REFERENCES users(id) ON DELETE CASCADE; (user_id) REFERENCES users(id) ON DELETE CASCADE

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('attendance_punches_id_seq'::regclass) |
| user_id | integer | no |  |
| punch_type | text | no |  |
| punched_at | timestamp without time zone | no | now() |

## audit_log

Who did what and when (insert-only): logins, prints, voids, settings, access changes  **Insert-only** (trigger ird_insert_only).

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('audit_log_id_seq'::regclass) |
| at | timestamp with time zone | no | now() |
| username | text | yes |  |
| action | text | no |  |
| ref | text | yes |  |
| detail | text | yes |  |
| ip | text | yes |  |

## bestseller_cache

Cached best-seller figures for the dashboard

Primary key: (id)
Foreign keys: (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE; (menu_item_id) REFERENCES menu_items(id) ON DELETE CASCADE

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('bestseller_cache_id_seq'::regclass) |
| menu_item_id | integer | no |  |
| category_id | integer | yes |  |
| rank | integer | no |  |
| total_quantity | integer | no |  |
| computed_at | timestamp without time zone | no | now() |

## bill_print_logs

Every bill print and reprint (insert-only): copy number, reason, user  **Insert-only** (trigger ird_insert_only).

Primary key: (id)
Foreign keys: (order_id) REFERENCES orders(id); (order_id) REFERENCES orders(id)
Unique: btree (order_id, copy_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('bill_print_logs_id_seq'::regclass) |
| order_id | integer | no |  |
| bill_type | text | no |  |
| reason | text | no |  |
| printed_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| copy_no | integer | yes |  |

## cafe_tables

Café tables and hotel rooms kept as tables, with QR codes

Primary key: (id)
Unique: (table_number); (token); btree (table_number); btree (token)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('cafe_tables_id_seq'::regclass) |
| table_number | integer | no |  |
| qr_code | text | yes |  |
| token | text | no |  |
| is_active | boolean | no | true |
| created_at | timestamp with time zone | no | now() |
| is_occupied | boolean | no | false |
| opened_at | text | yes |  |
| name | text | yes |  |
| is_room | boolean | no | false |

## cash_days

Cash drawer days: opening, expected and counted cash

Primary key: (day)

| Column | Type | Null | Default |
|---|---|---|---|
| day | date | no |  |
| opening_balance | numeric | no | '0'::numeric |
| status | text | no | 'open'::text |
| expected_closing | numeric | yes |  |
| counted_closing | numeric | yes |  |
| difference | numeric | yes |  |
| note | text | yes |  |
| opened_by | text | yes |  |
| opened_at | timestamp without time zone | yes | now() |
| closed_by | text | yes |  |
| closed_at | timestamp without time zone | yes |  |

## cash_movements

Cash in and out of the drawer (petty cash, deposits) with voucher numbers

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('cash_movements_id_seq'::regclass) |
| day | date | no |  |
| kind | text | no |  |
| amount | numeric | no |  |
| description | text | yes |  |
| reference | text | yes |  |
| bank_account | text | yes |  |
| account_code | text | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## costing_settings

Cost and margin settings for reports

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | 1 |
| allocation_method | text | no | 'per_dish'::text |
| expected_monthly_dishes | integer | yes |  |
| include_one_time | boolean | no | true |
| volume_basis | text | no | 'auto'::text |
| volume_month | text | yes |  |

## course_batches

Course batches and dates

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('course_batches_id_seq'::regclass) |
| course_id | integer | no |  |
| name | text | no |  |
| start_date | date | no |  |
| end_date | date | no |  |
| capacity | integer | yes |  |
| trainer | text | yes |  |
| status | text | no | 'planned'::text |
| dates_note | text | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## course_charges

Extra course charges

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('course_charges_id_seq'::regclass) |
| course_id | integer | no |  |
| name | text | no |  |
| amount | numeric | no |  |
| earned | text | no | 'end'::text |
| active | boolean | no | true |

## courses

Barista courses with VAT treatment

Primary key: (id)
Unique: (code); btree (code)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('courses_id_seq'::regclass) |
| code | text | no |  |
| name | text | no |  |
| fee | numeric | no |  |
| length_days | integer | no |  |
| hours | integer | yes |  |
| vat_treatment | text | no | 'taxable'::text |
| active | boolean | no | true |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| updated_at | timestamp without time zone | no | now() |

## credit_note_items

Items and amounts on each credit note

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('credit_note_items_id_seq'::regclass) |
| note_id | integer | no |  |
| order_item_id | integer | no |  |
| description | text | no |  |
| quantity | integer | no |  |
| unit_price | numeric | no |  |
| amount | numeric | no |  |

## credit_notes

Credit notes against sales invoices (gap-free CN numbers)

Primary key: (id)
Unique: (note_no); btree (note_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('credit_notes_id_seq'::regclass) |
| note_no | text | no |  |
| order_id | integer | no |  |
| customer_id | integer | no |  |
| note_date | date | no |  |
| reason | text | no |  |
| subtotal | numeric | no |  |
| vat_amount | numeric | no | '0'::numeric |
| total | numeric | no |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp with time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |
| kind | text | no | 'note'::text |
| stock_restored | boolean | no | false |
| reissued_order_id | integer | yes |  |

## credit_settings

Default credit days and limit

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no |  |
| default_credit_days | integer | no | 15 |
| default_credit_limit | numeric | yes |  |
| updated_by | text | yes |  |
| updated_at | timestamp with time zone | yes |  |

## customer_receipts

Receipts from customers (RV), with TDS withheld and certificate number

Primary key: (id)
Foreign keys: (customer_id) REFERENCES loyalty_customers(id)
Unique: (voucher_no); btree (voucher_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('customer_receipts_id_seq'::regclass) |
| voucher_no | text | no |  |
| customer_id | integer | no |  |
| receipt_date | date | no |  |
| mode | text | no |  |
| amount | numeric | no |  |
| reference | text | yes |  |
| notes | text | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp with time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |
| bank_account | text | yes |  |
| tds_amount | numeric | no | '0'::numeric |
| tds_reference | text | yes |  |
| tds_reference_by | text | yes |  |
| tds_reference_at | timestamp with time zone | yes |  |

## day_reopens

Every admin reopen of a locked day: who, when, why

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('day_reopens_id_seq'::regclass) |
| day | date | no |  |
| reason | text | no |  |
| reopened_by | text | no |  |
| reopened_at | timestamp without time zone | no | now() |

## debit_note_allocations

Debit notes set against bills

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('debit_note_allocations_id_seq'::regclass) |
| debit_note_id | integer | no |  |
| bill_id | integer | no |  |
| amount | numeric | no |  |
| created_by | text | yes |  |
| created_at | timestamp with time zone | no | now() |

## debit_note_items

Items on a debit note

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('debit_note_items_id_seq'::regclass) |
| debit_note_id | integer | no |  |
| bill_item_id | integer | no |  |
| inventory_item_id | integer | no |  |
| item_name | text | no |  |
| department | text | no |  |
| quantity | numeric | no |  |
| unit | text | no |  |
| amount | numeric | no |  |
| vat_amount | numeric | no | '0'::numeric |
| line_total | numeric | no |  |
| reason | text | yes |  |
| stock_before | numeric | no |  |
| stock_after | numeric | no |  |
| expense_id | integer | yes |  |

## debit_notes

Debit notes (goods returned to a supplier)

Primary key: (id)
Unique: btree (note_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('debit_notes_id_seq'::regclass) |
| note_no | text | no |  |
| supplier_id | integer | no |  |
| bill_id | integer | no |  |
| note_date | date | no |  |
| reason | text | no |  |
| subtotal | numeric | no |  |
| vat_amount | numeric | no | '0'::numeric |
| total | numeric | no |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp with time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |

## employees

Employees for payroll

Primary key: (id)
Unique: (code); btree (code)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('employees_id_seq'::regclass) |
| code | text | no |  |
| name | text | no |  |
| phone | text | yes |  |
| address | text | yes |  |
| pan | text | yes |  |
| citizenship_no | text | yes |  |
| join_date | date | no |  |
| leave_date | date | yes |  |
| leave_reason | text | yes |  |
| department | text | no |  |
| designation | text | yes |  |
| tax_status | text | no | 'single'::text |
| ssf_registered | boolean | no | false |
| ssf_no | text | yes |  |
| pay_via | text | no | 'bank'::text |
| bank_name | text | yes |  |
| bank_account_no | text | yes |  |
| ot_rate | numeric | yes |  |
| user_id | integer | yes |  |
| status | text | no | 'active'::text |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| updated_at | timestamp without time zone | no | now() |

## enrolments

Students enrolled in batches

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('enrolments_id_seq'::regclass) |
| customer_id | integer | no |  |
| bill_to_id | integer | no |  |
| batch_id | integer | no |  |
| admitted_on | date | no |  |
| standard_fee | numeric | no |  |
| charges_total | numeric | no | '0'::numeric |
| discount | numeric | no | '0'::numeric |
| discount_reason | text | yes |  |
| discount_by | text | yes |  |
| net_fee | numeric | no |  |
| status | text | no | 'admitted'::text |
| certificate_no | text | yes |  |
| certificate_date | date | yes |  |
| withdrawn_on | date | yes |  |
| withdraw_reason | text | yes |  |
| withdrawn_by | text | yes |  |
| completed_by | text | yes |  |
| completed_at | timestamp without time zone | yes |  |
| notes | text | yes |  |
| admitted_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## equipment_items

Equipment register

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('equipment_items_id_seq'::regclass) |
| name | text | no |  |
| description | text | yes |  |
| purchase_date | text | yes |  |
| purchase_price | numeric | yes |  |
| condition | text | no | 'good'::text |
| notes | text | yes |  |
| created_at | timestamp without time zone | no | now() |
| quantity | integer | no | 1 |
| unit_price | numeric | yes |  |
| department | text | no | 'kitchen'::text |

## equipment_logs

Equipment maintenance and status log

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('equipment_logs_id_seq'::regclass) |
| equipment_item_id | integer | no | nextval('equipment_logs_equipment_item_id_seq'::regclass) |
| action | text | no |  |
| notes | text | yes |  |
| cost | numeric | yes |  |
| changed_by | text | yes | 'staff'::text |
| created_at | timestamp without time zone | no | now() |
| equipment_name | text | yes |  |
| department | text | yes |  |
| quantity_before | integer | yes |  |
| quantity_after | integer | yes |  |

## expense_account_map

Expense category to ledger account, with the accountant's confirmation

Primary key: (category)

| Column | Type | Null | Default |
|---|---|---|---|
| category | text | no |  |
| account_code | text | no |  |
| confirmed_by | text | yes |  |
| confirmed_at | timestamp without time zone | yes |  |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |

## expense_attachments

Receipt pictures attached to expenses

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('expense_attachments_id_seq'::regclass) |
| expense_id | integer | no |  |
| original_name | text | no |  |
| stored_name | text | no |  |
| mime_type | text | no |  |
| size_bytes | integer | no |  |
| uploaded_by | text | no |  |
| uploaded_at | timestamp without time zone | no | now() |

## expense_changes

History of every expense edit and void

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('expense_changes_id_seq'::regclass) |
| expense_id | integer | no |  |
| action | text | no |  |
| details | text | yes |  |
| changed_by | text | no |  |
| changed_at | timestamp without time zone | no | now() |

## expenses

Expenses other than stock: category, bill, PAN or VAT bill, payment, TDS

Primary key: (id)
Unique: btree (voucher_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('expenses_id_seq'::regclass) |
| expense_date | date | no |  |
| type | text | no |  |
| category | text | no |  |
| subcategory | text | yes |  |
| description | text | yes |  |
| vendor | text | yes |  |
| amount | numeric | no |  |
| payment_method | text | no | 'cash'::text |
| bank_account | text | yes |  |
| is_recurring | boolean | no | false |
| paid_from_drawer | boolean | no | false |
| bill_number | text | yes |  |
| voucher_no | text | yes |  |
| purchase_bill_id | integer | yes |  |
| purchase_bill_item_id | integer | yes |  |
| debit_note_id | integer | yes |  |
| frequency | text | yes |  |
| inventory_item_id | integer | yes |  |
| purchase_quantity | numeric | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |
| bill_type | text | yes |  |
| input_vat_claimed | boolean | no | false |
| vat_amount | numeric | no | '0'::numeric |
| supplier_pan | text | yes |  |
| tds_type | text | yes |  |
| tds_rate | numeric | yes |  |
| tds_amount | numeric | no | '0'::numeric |

## fee_allocations

Receipts set against fee invoices

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('fee_allocations_id_seq'::regclass) |
| receipt_id | integer | no |  |
| fee_invoice_id | integer | no |  |
| amount | numeric | no |  |
| released_by_note_id | integer | yes |  |
| created_by | text | yes |  |
| created_at | timestamp without time zone | no | now() |

## fee_credit_notes

Fee credit notes on withdrawal (FC)

Primary key: (id)
Unique: (note_no); btree (note_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('fee_credit_notes_id_seq'::regclass) |
| note_no | text | no |  |
| invoice_id | integer | no |  |
| enrolment_id | integer | no |  |
| customer_id | integer | no |  |
| note_date | date | no |  |
| kind | text | no |  |
| fee | numeric | no |  |
| vat_amount | numeric | no | '0'::numeric |
| total | numeric | no |  |
| part_2350 | numeric | no | '0'::numeric |
| part_4100 | numeric | no | '0'::numeric |
| default_fee | numeric | yes |  |
| reason | text | no |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## fee_invoice_lines

Lines on fee invoices

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('fee_invoice_lines_id_seq'::regclass) |
| invoice_id | integer | no |  |
| kind | text | no |  |
| name | text | no |  |
| amount | numeric | no |  |
| earned | text | no | 'course'::text |

## fee_invoices

Course fee invoices (FI)

Primary key: (id)
Unique: (invoice_no); btree (invoice_no); btree (tax_invoice_no) WHERE (tax_invoice_no IS NOT NULL)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('fee_invoices_id_seq'::regclass) |
| invoice_no | text | no |  |
| enrolment_id | integer | no |  |
| customer_id | integer | no |  |
| invoice_date | date | no |  |
| vat_treatment | text | no |  |
| net | numeric | no |  |
| taxable | numeric | no | '0'::numeric |
| non_taxable | numeric | no | '0'::numeric |
| vat_rate | numeric | yes |  |
| vat_amount | numeric | no | '0'::numeric |
| total | numeric | no |  |
| tax_invoice_no | text | yes |  |
| tax_invoice_at | timestamp without time zone | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## fee_refunds

Fee refunds (RF)

Primary key: (id)
Unique: (voucher_no); btree (voucher_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('fee_refunds_id_seq'::regclass) |
| voucher_no | text | no |  |
| receipt_id | integer | no |  |
| customer_id | integer | no |  |
| refund_date | date | no |  |
| amount | numeric | no |  |
| paid_via | text | no |  |
| bank_account | text | yes |  |
| reference | text | yes |  |
| cv_no | text | yes |  |
| reason | text | no |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## fee_schedule

Instalment due dates

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('fee_schedule_id_seq'::regclass) |
| enrolment_id | integer | no |  |
| instalment_no | integer | no |  |
| due_date | date | no |  |
| amount | numeric | no |  |

## fx_rates

USD rates from Nepal Rastra Bank or entered with a reason

Primary key: (id)
Unique: btree (currency, day)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('fx_rates_id_seq'::regclass) |
| currency | text | no |  |
| day | date | no |  |
| buy | numeric | yes |  |
| sell | numeric | no |  |
| source | text | no |  |
| reason | text | yes |  |
| entered_by | text | yes |  |
| created_at | timestamp without time zone | no | now() |

## hotel_channel_room_map

Channel room codes

Primary key: (id)
Foreign keys: (channel_id) REFERENCES hotel_channels(id); (room_type_id) REFERENCES hotel_room_types(id)
Unique: btree (channel_id, lower(platform_room_name))

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_channel_room_map_id_seq'::regclass) |
| channel_id | integer | no |  |
| platform_room_name | text | no |  |
| room_type_id | integer | no |  |

## hotel_channels

Booking channels (direct, walk-in, platforms, agencies)

Primary key: (id)
Unique: btree (code)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_channels_id_seq'::regclass) |
| code | text | no |  |
| name | text | no |  |
| kind | text | no |  |
| collect_model | text | no | 'hotel_collects'::text |
| commission_pct | numeric | yes |  |
| active | boolean | no | true |

## hotel_charge_items

Extra charge items (laundry, extra bed)

Primary key: (id)
Unique: btree (name)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_charge_items_id_seq'::regclass) |
| name | text | no |  |
| amount | numeric | no |  |
| includes_vat | boolean | no | true |
| active | boolean | no | true |
| sort_order | integer | no | 0 |

## hotel_credit_note_lines

Credit note lines (insert-only)  **Insert-only** (trigger hotel_doc_insert_only).

Primary key: (id)
Foreign keys: (note_id) REFERENCES hotel_credit_notes(id); (invoice_line_id) REFERENCES hotel_invoice_lines(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_credit_note_lines_id_seq'::regclass) |
| note_id | integer | no |  |
| invoice_line_id | integer | no |  |
| amount | numeric | no |  |
| net | numeric | no |  |
| vat | numeric | no |  |

## hotel_credit_notes

Hotel credit notes (insert-only, SD-CN- series)  **Insert-only** (trigger hotel_doc_insert_only).

Primary key: (id)
Foreign keys: (invoice_id) REFERENCES hotel_invoices(id)
Unique: btree (note_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_credit_notes_id_seq'::regclass) |
| note_no | text | no |  |
| invoice_id | integer | no |  |
| note_date | date | no |  |
| kind | text | no |  |
| reason | text | no |  |
| net | numeric | no |  |
| vat | numeric | no |  |
| total | numeric | no |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## hotel_folio_lines

Charges on a guest's folio (insert-only)  **Insert-only** (trigger hotel_doc_insert_only).

Primary key: (id)
Foreign keys: (reservation_id) REFERENCES hotel_reservations(id); (charge_item_id) REFERENCES hotel_charge_items(id); (reverses_id) REFERENCES hotel_folio_lines(id)
Unique: btree (reverses_id) WHERE (reverses_id IS NOT NULL)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_folio_lines_id_seq'::regclass) |
| reservation_id | integer | no |  |
| day | date | no |  |
| kind | text | no |  |
| charge_item_id | integer | yes |  |
| description | text | no |  |
| quantity | numeric | no | 1 |
| unit_amount | numeric | no |  |
| amount | numeric | no |  |
| includes_vat | boolean | no | true |
| reverses_id | integer | yes |  |
| reason | text | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## hotel_ical_conflicts

Double bookings found by calendar sync

Primary key: (id)
Unique: btree (event_id, night)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_ical_conflicts_id_seq'::regclass) |
| table_id | integer | no |  |
| night | date | no |  |
| event_id | integer | no |  |
| held_by | text | no |  |
| held_reservation_id | integer | yes |  |
| held_block_id | integer | yes |  |
| found_at | timestamp without time zone | no | now() |
| emailed_at | timestamp without time zone | yes |  |
| resolved_by | text | yes |  |
| resolved_at | timestamp without time zone | yes |  |
| note | text | yes |  |

## hotel_ical_events

Events read from platform calendars

Primary key: (id)
Unique: btree (feed_id, uid)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_ical_events_id_seq'::regclass) |
| feed_id | integer | no |  |
| uid | text | no |  |
| summary | text | yes |  |
| description | text | yes |  |
| start_date | date | no |  |
| end_date | date | no |  |
| kind | text | no |  |
| platform_ref | text | yes |  |
| status | text | no | 'active'::text |
| missed | integer | no | 0 |
| reservation_id | integer | yes |  |
| block_id | integer | yes |  |
| first_seen_at | timestamp without time zone | no | now() |
| last_seen_at | timestamp without time zone | no | now() |
| gone_at | timestamp without time zone | yes |  |
| ignored_by | text | yes |  |
| ignored_at | timestamp without time zone | yes |  |

## hotel_ical_exports

Secret calendar export links (token hash only)

Primary key: (id)
Unique: btree (token_hash); btree (table_id, channel_id) WHERE (revoked_at IS NULL)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_ical_exports_id_seq'::regclass) |
| table_id | integer | no |  |
| channel_id | integer | no |  |
| token_hash | text | no |  |
| token_hint | text | no |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| revoked_by | text | yes |  |
| revoked_at | timestamp without time zone | yes |  |
| last_read_at | timestamp without time zone | yes |  |
| read_count | integer | no | 0 |

## hotel_ical_feeds

Calendar import links per room and platform

Primary key: (id)
Unique: btree (table_id, channel_id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_ical_feeds_id_seq'::regclass) |
| table_id | integer | no |  |
| channel_id | integer | no |  |
| url | text | no |  |
| url_host | text | no |  |
| unrecognised | text | no | 'hold'::text |
| active | boolean | no | true |
| etag | text | yes |  |
| last_modified | text | yes |  |
| last_fetch_at | timestamp without time zone | yes |  |
| last_ok_at | timestamp without time zone | yes |  |
| last_error | text | yes |  |
| failures | integer | no | 0 |
| failing_since | timestamp without time zone | yes |  |
| alerted_at | timestamp without time zone | yes |  |
| next_fetch_at | timestamp without time zone | no | now() |
| event_count | integer | yes |  |
| window_to | date | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |

## hotel_invoice_lines

Invoice lines (insert-only)  **Insert-only** (trigger hotel_doc_insert_only).

Primary key: (id)
Foreign keys: (invoice_id) REFERENCES hotel_invoices(id); (folio_line_id) REFERENCES hotel_folio_lines(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_invoice_lines_id_seq'::regclass) |
| invoice_id | integer | no |  |
| kind | text | no |  |
| night | date | yes |  |
| folio_line_id | integer | yes |  |
| description | text | no |  |
| quantity | numeric | no | 1 |
| currency | text | no | 'NPR'::text |
| foreign_amount | numeric | yes |  |
| includes_vat | boolean | no |  |
| amount | numeric | no |  |
| net | numeric | no |  |
| vat | numeric | no |  |

## hotel_invoices

Sulimha tax and abbreviated invoices (insert-only, SD- series)  **Insert-only** (trigger hotel_doc_insert_only).

Primary key: (id)
Foreign keys: (reservation_id) REFERENCES hotel_reservations(id)
Unique: btree (invoice_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_invoices_id_seq'::regclass) |
| invoice_no | text | no |  |
| kind | text | no |  |
| reservation_id | integer | no |  |
| stay_id | integer | yes |  |
| invoice_date | date | no |  |
| buyer_name | text | no |  |
| buyer_pan | text | yes |  |
| buyer_address | text | yes |  |
| seller_name | text | no |  |
| seller_address | text | no |  |
| seller_pan | text | no |  |
| channel_name | text | yes |  |
| booking_ref | text | yes |  |
| room | text | yes |  |
| arrival | date | yes |  |
| departure | date | yes |  |
| net | numeric | no |  |
| vat | numeric | no |  |
| total | numeric | no |  |
| usd_rate | numeric | yes |  |
| usd_rate_day | date | yes |  |
| usd_total | numeric | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## hotel_payments

Hotel deposits and payments (only a void flag may change)  **Only the void flag may change** (trigger hotel_payment_void_only).

Primary key: (id)
Foreign keys: (reservation_id) REFERENCES hotel_reservations(id); (channel_id) REFERENCES hotel_channels(id)
Unique: btree (receipt_no) WHERE (receipt_no IS NOT NULL)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_payments_id_seq'::regclass) |
| receipt_no | text | yes |  |
| reservation_id | integer | no |  |
| kind | text | no |  |
| mode | text | yes |  |
| bank | text | yes |  |
| channel_id | integer | yes |  |
| day | date | no |  |
| amount | numeric | no |  |
| usd_amount | numeric | yes |  |
| reference | text | yes |  |
| reason | text | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## hotel_print_log

Every hotel document print and reprint (insert-only)  **Insert-only** (trigger hotel_doc_insert_only).

Primary key: (id)
Unique: btree (doc_type, doc_id, copy_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_print_log_id_seq'::regclass) |
| doc_type | text | no |  |
| doc_id | integer | no |  |
| copy_no | integer | no |  |
| reason | text | yes |  |
| printed_by | text | no |  |
| printed_at | timestamp without time zone | no | now() |

## hotel_rates

Room rates per type, season and channel

Primary key: (id)
Foreign keys: (room_type_id) REFERENCES hotel_room_types(id); (season_id) REFERENCES hotel_seasons(id)
Unique: btree (room_type_id, COALESCE(season_id, 0), currency)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_rates_id_seq'::regclass) |
| room_type_id | integer | no |  |
| season_id | integer | yes |  |
| currency | text | no | 'NPR'::text |
| rate | numeric | no |  |
| extra_bed_rate | numeric | yes |  |
| includes_vat | boolean | no | true |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |

## hotel_reservation_events

History of each booking (insert-only)  **Insert-only** (trigger hotel_history_insert_only).

Primary key: (id)
Foreign keys: (reservation_id) REFERENCES hotel_reservations(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_reservation_events_id_seq'::regclass) |
| reservation_id | integer | no |  |
| event | text | no |  |
| detail | jsonb | no | '{}'::jsonb |
| user_name | text | no |  |
| created_at | timestamp without time zone | no | now() |

## hotel_reservations

Bookings: guest, room, dates, channel, status, source

Primary key: (id)
Foreign keys: (table_id) REFERENCES cafe_tables(id); (customer_id) REFERENCES loyalty_customers(id); (channel_id) REFERENCES hotel_channels(id); (stay_id) REFERENCES room_stays(id)
Unique: btree (channel_id, booking_ref) WHERE (booking_ref IS NOT NULL)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_reservations_id_seq'::regclass) |
| table_id | integer | no |  |
| customer_id | integer | no |  |
| channel_id | integer | no |  |
| booking_ref | text | yes |  |
| platform_room_name | text | yes |  |
| collect_model | text | no | 'hotel_collects'::text |
| commission_pct | numeric | yes |  |
| arrival | date | no |  |
| departure | date | no |  |
| adults | integer | no | 1 |
| children | integer | no | 0 |
| extra_bed | boolean | no | false |
| breakfast_included | boolean | no | true |
| currency | text | no | 'NPR'::text |
| status | text | no | 'confirmed'::text |
| stay_id | integer | yes |  |
| notes | text | yes |  |
| cancel_reason | text | yes |  |
| backfilled | boolean | no | false |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |
| nationality | text | yes |  |
| id_type | text | yes |  |
| id_no | text | yes |  |
| source | text | no | 'app'::text |
| to_complete | boolean | no | false |
| ical_event_id | integer | yes |  |
| platform_alert | text | yes |  |
| platform_alert_at | timestamp without time zone | yes |  |

## hotel_room_blocks

Rooms blocked (maintenance, platform holds)

Primary key: (id)
Foreign keys: (table_id) REFERENCES cafe_tables(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_room_blocks_id_seq'::regclass) |
| table_id | integer | no |  |
| from_date | date | no |  |
| to_date | date | no |  |
| reason | text | no |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| released_by | text | yes |  |
| released_at | timestamp without time zone | yes |  |
| ical_event_id | integer | yes |  |

## hotel_room_nights

One row per booked room night (no double booking)

Primary key: (id)
Foreign keys: (table_id) REFERENCES cafe_tables(id); (reservation_id) REFERENCES hotel_reservations(id); (block_id) REFERENCES hotel_room_blocks(id)
Unique: btree (table_id, night)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_room_nights_id_seq'::regclass) |
| table_id | integer | no |  |
| night | date | no |  |
| kind | text | no |  |
| reservation_id | integer | yes |  |
| block_id | integer | yes |  |
| rate | numeric | yes |  |
| currency | text | yes |  |
| includes_vat | boolean | yes |  |

## hotel_room_status_log

Housekeeping status changes (insert-only)  **Insert-only** (trigger hotel_history_insert_only).

Primary key: (id)
Foreign keys: (table_id) REFERENCES cafe_tables(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_room_status_log_id_seq'::regclass) |
| table_id | integer | no |  |
| from_status | text | yes |  |
| to_status | text | no |  |
| reason | text | yes |  |
| user_name | text | no |  |
| created_at | timestamp without time zone | no | now() |

## hotel_room_types

Room types

Primary key: (id)
Unique: btree (name)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_room_types_id_seq'::regclass) |
| name | text | no |  |
| pax | integer | no | 2 |
| sort_order | integer | no | 0 |
| active | boolean | no | true |

## hotel_rooms

Hotel rooms

Primary key: (table_id)
Foreign keys: (table_id) REFERENCES cafe_tables(id); (room_type_id) REFERENCES hotel_room_types(id)

| Column | Type | Null | Default |
|---|---|---|---|
| table_id | integer | no |  |
| room_type_id | integer | yes |  |
| status | text | no | 'ready'::text |
| prev_status | text | yes |  |
| status_by | text | yes |  |
| status_at | timestamp without time zone | yes |  |

## hotel_seasons

Rate seasons

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('hotel_seasons_id_seq'::regclass) |
| name | text | no |  |
| from_date | date | no |  |
| to_date | date | no |  |

## hotel_settings

Sulimha Durbar's name, PAN, address, times, VAT switch, calendar alert emails

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no |  |
| breakfast_price | numeric | no | '800'::numeric |
| sulimha_customer_id | integer | yes |  |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |
| check_in_time | text | no | '13:00'::text |
| check_out_time | text | no | '12:00'::text |
| clean_before_check_in | boolean | no | true |
| sulimha_name | text | no | 'Sulimha Durbar'::text |
| sulimha_address | text | no | 'Sulimha-16, Pimbahal, Patan, Nepal'::text |
| sulimha_pan | text | yes |  |
| sulimha_books_start | date | no | '2027-01-15'::date |
| room_charge_warn_days | integer | no | 7 |
| sulimha_vat_enabled | boolean | no | false |
| sulimha_vat_start_date | date | yes |  |
| sulimha_vat_by | text | yes |  |
| sulimha_vat_at | timestamp without time zone | yes |  |
| ical_alert_emails | text | yes |  |
| ical_guest_id | integer | yes |  |

## income_tax_slabs

Salary tax slabs per year

Primary key: (id)
Unique: (fiscal_year, tax_status, seq); btree (fiscal_year, tax_status, seq)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('income_tax_slabs_id_seq'::regclass) |
| fiscal_year | text | no |  |
| tax_status | text | no |  |
| seq | integer | no |  |
| upto | numeric | yes |  |
| rate | numeric | no |  |
| note | text | yes |  |
| set_by | text | no |  |
| updated_at | timestamp without time zone | no | now() |
| confirmed_by | text | yes |  |
| confirmed_at | timestamp without time zone | yes |  |

## ingredient_components

Ingredients made from other ingredients (prepared items)

Primary key: (parent_item_id, child_item_id)
Unique: btree (parent_item_id, child_item_id)

| Column | Type | Null | Default |
|---|---|---|---|
| parent_item_id | integer | no |  |
| child_item_id | integer | no |  |
| quantity | numeric | no |  |

## ingredient_price_history

Ingredient cost changes over time

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('ingredient_price_history_id_seq'::regclass) |
| inventory_item_id | integer | no |  |
| supplier_id | integer | no |  |
| bill_id | integer | no |  |
| bill_item_id | integer | no |  |
| bill_date | date | no |  |
| quantity | numeric | no |  |
| unit | text | no |  |
| rate | numeric | no |  |
| landed_unit_cost | numeric | no |  |
| returned_quantity | numeric | no | '0'::numeric |
| status | text | no | 'active'::text |
| created_at | timestamp with time zone | no | now() |

## ingredient_suppliers

Which supplier supplies each ingredient

Primary key: (id)
Unique: btree (inventory_item_id, supplier_id); btree (inventory_item_id) WHERE (is_preferred = true)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('ingredient_suppliers_id_seq'::regclass) |
| inventory_item_id | integer | no |  |
| supplier_id | integer | no |  |
| is_preferred | boolean | no | false |
| created_by | text | yes |  |
| created_at | timestamp with time zone | no | now() |

## inventory_adjustment_requests

Stock changes waiting for approval

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('inventory_adjustment_requests_id_seq'::regclass) |
| inventory_item_id | integer | no |  |
| quantity | numeric | no |  |
| reason | text | no |  |
| status | text | no | 'pending'::text |
| requested_by | text | no |  |
| requested_at | timestamp without time zone | no | now() |
| resolved_by | text | yes |  |
| resolved_at | timestamp without time zone | yes |  |
| resolution_note | text | yes |  |

## inventory_items

Ingredients: unit, stock, cost, minimum level, department

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('inventory_items_id_seq'::regclass) |
| name | text | no |  |
| current_stock | numeric | no | '0'::numeric |
| unit | text | no |  |
| min_stock_level | numeric | yes |  |
| calories_per_unit | numeric | yes |  |
| created_at | timestamp with time zone | no | now() |
| updated_at | timestamp with time zone | no | now() |
| department | text | no | 'kitchen'::text |
| batch_yield | numeric | no | '1'::numeric |
| category | text | yes |  |
| cost_per_unit | numeric | yes |  |
| last_purchase_price | numeric | yes |  |
| last_purchase_qty | numeric | yes |  |
| last_purchase_date | text | yes |  |
| last_supplier | text | yes |  |

## inventory_logs

Every stock movement (sale, purchase, waste, count, return)

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('inventory_logs_id_seq'::regclass) |
| inventory_item_id | integer | no |  |
| change_amount | numeric | no |  |
| stock_before | numeric | no |  |
| stock_after | numeric | no |  |
| reason | text | no |  |
| order_id | integer | yes |  |
| changed_by | text | yes |  |
| created_at | timestamp with time zone | no | now() |
| menu_item_id | integer | yes |  |
| kind | text | yes |  |
| unit_cost | numeric | yes |  |

## invoice_sequences

Gap-free invoice number series per fiscal year

Primary key: (fiscal_year)

| Column | Type | Null | Default |
|---|---|---|---|
| fiscal_year | text | no |  |
| last_number | integer | no | 0 |

## journal_entries

Journal entry headers (insert-only): number, date, voucher type, source document  **Insert-only** (trigger gl_immutable).

Primary key: (id)
Unique: btree (entry_no); btree (reverses_entry_id) WHERE (reverses_entry_id IS NOT NULL); btree (source_type, source_id, revision) WHERE ((source_type IS NOT NULL) AND (kind = ANY (ARRAY['post'::text, 'opening'::text])))

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('journal_entries_id_seq'::regclass) |
| entry_no | text | no |  |
| voucher_type | text | no |  |
| entry_date | date | no |  |
| fiscal_year | text | no |  |
| narration | text | no |  |
| source_type | text | yes |  |
| source_id | integer | yes |  |
| source_ref | text | yes |  |
| kind | text | no |  |
| revision | integer | no | 1 |
| reverses_entry_id | integer | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## journal_lines

Journal entry lines (insert-only): account, debit, credit, customer, supplier or employee  **Insert-only** (trigger gl_immutable).

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('journal_lines_id_seq'::regclass) |
| entry_id | integer | no |  |
| line_no | integer | no |  |
| account_code | text | no |  |
| debit | numeric | no | '0'::numeric |
| credit | numeric | no | '0'::numeric |
| customer_id | integer | yes |  |
| supplier_id | integer | yes |  |
| employee_id | integer | yes |  |
| memo | text | yes |  |

## ledger_settings

Ledger start date, lock days, opening status, VAT switch and VAT number, TDS base, abbreviated-invoice limit

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no |  |
| start_date | date | no |  |
| lock_after_days | integer | no | 3 |
| opening_status | text | no | 'draft'::text |
| opening_entry_id | integer | yes |  |
| opening_confirmed_by | text | yes |  |
| opening_confirmed_at | timestamp without time zone | yes |  |
| vat_enabled | boolean | no | false |
| vat_start_date | date | yes |  |
| vat_number | text | yes |  |
| tds_base | text | no | 'excl_vat'::text |
| tds_receivable_rate | numeric | no | 15.00 |
| tds_receivable_rate_confirmed_by | text | yes |  |
| tds_receivable_rate_confirmed_at | timestamp without time zone | yes |  |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | yes |  |
| abbreviated_invoice_limit | numeric | no | 10000 |

## loyalty_customers

Customers: members, hotel guests, credit customers, PAN, credit terms

Primary key: (id)
Unique: (phone); btree (phone); btree (email) WHERE ((kind = 'member'::text) AND (email IS NOT NULL))

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('loyalty_customers_id_seq'::regclass) |
| name | text | no |  |
| phone | text | yes |  |
| email | text | yes |  |
| total_points | integer | no | 0 |
| total_orders | integer | no | 0 |
| total_spent | numeric | no | '0'::numeric |
| created_at | timestamp with time zone | no | now() |
| loop_number | integer | no | 1 |
| credit_limit | numeric | yes |  |
| credit_days | integer | yes |  |
| kind | text | no | 'member'::text |
| archived | boolean | no | false |
| archived_by | text | yes |  |
| archived_at | timestamp without time zone | yes |  |
| promoted_by | text | yes |  |
| promoted_at | timestamp without time zone | yes |  |
| pays_monthly | boolean | no | false |
| pan | text | yes |  |

## loyalty_email_verifications

Email codes for loyalty sign-in

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('loyalty_email_verifications_id_seq'::regclass) |
| phone | text | no |  |
| email | text | no |  |
| otp | text | no |  |
| expires_at | timestamp without time zone | no |  |
| verified | boolean | no | false |
| created_at | timestamp without time zone | no | now() |
| request_count | integer | no | 1 |
| last_requested_at | timestamp without time zone | no | now() |

## loyalty_point_logs

Every change to a member's points

Primary key: (id)
Foreign keys: (loyalty_customer_id) REFERENCES loyalty_customers(id) ON DELETE CASCADE; (loyalty_customer_id) REFERENCES loyalty_customers(id) ON DELETE CASCADE

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('loyalty_point_logs_id_seq'::regclass) |
| loyalty_customer_id | integer | no |  |
| points_change | integer | no |  |
| reason | text | no |  |
| changed_by | text | no | 'admin'::text |
| created_at | timestamp without time zone | no | now() |

## loyalty_redemptions

Rewards redeemed per level and cycle

Primary key: (id)
Foreign keys: (loyalty_customer_id) REFERENCES loyalty_customers(id) ON DELETE CASCADE; (loyalty_customer_id) REFERENCES loyalty_customers(id) ON DELETE CASCADE
Unique: (loyalty_customer_id, level, loop_number); btree (loyalty_customer_id, level, loop_number)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('loyalty_redemptions_id_seq'::regclass) |
| loyalty_customer_id | integer | no |  |
| level | integer | no |  |
| loop_number | integer | no |  |
| order_id | integer | yes |  |
| redeemed_at | timestamp without time zone | no | now() |

## menu_categories

Menu categories, each Food or Beverage

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('menu_categories_id_seq'::regclass) |
| name | text | no |  |
| display_order | integer | no | 0 |
| created_at | timestamp with time zone | no | now() |
| revenue_kind | text | yes |  |

## menu_changelogs

History of menu changes

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('menu_changelogs_id_seq'::regclass) |
| menu_item_id | integer | yes |  |
| category_id | integer | yes |  |
| action | text | no |  |
| field_changed | text | yes |  |
| old_value | text | yes |  |
| new_value | text | yes |  |
| changed_by | text | no | 'admin'::text |
| created_at | timestamp without time zone | no | now() |

## menu_items

Menu items: price, category, availability, retired

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('menu_items_id_seq'::regclass) |
| name | text | no |  |
| description | text | yes |  |
| price | numeric | no |  |
| category_id | integer | yes |  |
| is_available | boolean | no | true |
| image_url | text | yes |  |
| calories | integer | yes |  |
| created_at | timestamp with time zone | no | now() |
| video_url | text | yes |  |
| operating_profile_id | integer | yes |  |
| is_breakfast | boolean | no | false |
| retired_at | timestamp with time zone | yes |  |
| retired_by | text | yes |  |
| retire_reason | text | yes |  |
| replaced_by_id | integer | yes |  |

## opening_balance_lines

Opening balances per account and party, before confirmation

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('opening_balance_lines_id_seq'::regclass) |
| account_code | text | no |  |
| customer_id | integer | yes |  |
| supplier_id | integer | yes |  |
| debit | numeric | no | '0'::numeric |
| credit | numeric | no | '0'::numeric |
| source | text | no | 'typed'::text |
| memo | text | yes |  |
| updated_by | text | yes |  |
| updated_at | timestamp without time zone | no | now() |

## opening_balance_log

History of opening-balance changes and the confirmation

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('opening_balance_log_id_seq'::regclass) |
| action | text | no |  |
| details | text | yes |  |
| changed_by | text | no |  |
| changed_at | timestamp without time zone | no | now() |

## operating_profile_usage

Resource use per operating profile

Primary key: (profile_id, resource_id)
Unique: btree (profile_id, resource_id)

| Column | Type | Null | Default |
|---|---|---|---|
| profile_id | integer | no |  |
| resource_id | integer | no |  |
| quantity | numeric | no | '0'::numeric |

## operating_profiles

Operating cost profiles (gas, electricity per item)

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('operating_profiles_id_seq'::regclass) |
| name | text | no |  |
| note | text | yes |  |

## operating_resources

Operating cost resources and unit costs

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('operating_resources_id_seq'::regclass) |
| name | text | no |  |
| unit | text | no |  |
| unit_cost | numeric | yes |  |
| expense_category | text | yes |  |
| sort_order | integer | no | 0 |

## order_corrections

Item removals and corrections on bills, with reason and user

Primary key: (id)
Foreign keys: (original_order_id) REFERENCES orders(id); (original_order_id) REFERENCES orders(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('order_corrections_id_seq'::regclass) |
| original_order_id | integer | no |  |
| correction_type | text | no |  |
| amount | numeric | no |  |
| reason | text | no |  |
| created_by | text | no | 'admin'::text |
| created_at | timestamp without time zone | no | now() |

## order_items

Items on a bill with price and quantity

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('order_items_id_seq'::regclass) |
| order_id | integer | no |  |
| menu_item_id | integer | no |  |
| quantity | integer | no |  |
| unit_price | numeric | no |  |
| subtotal | numeric | no |  |
| notes | text | yes |  |
| kot_number | integer | no | 1 |
| kot_at | timestamp without time zone | yes |  |
| kot_note | text | yes |  |
| kot_by | text | yes |  |
| kot_table | text | yes |  |
| unit_cost | numeric | yes |  |
| cost_complete | boolean | no | false |
| cost_estimated | boolean | no | false |

## order_kot_cancellations

Kitchen ticket cancellations, with reason and user

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('order_kot_cancellations_id_seq'::regclass) |
| order_id | integer | no |  |
| kot_number | integer | no |  |
| items_text | text | no |  |
| amount | numeric | no |  |
| reason | text | yes |  |
| cancelled_by | text | no |  |
| cancelled_at | timestamp without time zone | no | now() |
| kind | text | no | 'kot'::text |
| order_item_id | integer | yes |  |
| quantity | integer | yes |  |
| was_made | boolean | yes |  |

## order_payments

Payment parts of a bill by mode (cash, QR, card machine, credit)

Primary key: (id)
Foreign keys: (order_id) REFERENCES orders(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('order_payments_id_seq'::regclass) |
| order_id | integer | no |  |
| mode | text | no |  |
| amount | numeric | no |  |
| reference | text | yes |  |
| paid_at | timestamp with time zone | no | now() |
| created_by | text | yes |  |
| created_at | timestamp with time zone | no | now() |

## order_requests

Orders placed by guests from the table QR page, before staff accept

Primary key: (request_id)

| Column | Type | Null | Default |
|---|---|---|---|
| request_id | text | no |  |
| order_id | integer | yes |  |
| kot_number | integer | yes |  |
| merged | boolean | no | false |
| created_at | timestamp without time zone | no | now() |

## orders

Bills: table, status, totals, discount, VAT, invoice and tax-invoice numbers, paid date

Primary key: (id)
Unique: btree (tax_invoice_no) WHERE (tax_invoice_no IS NOT NULL)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('orders_id_seq'::regclass) |
| table_id | integer | yes |  |
| total_amount | numeric | no |  |
| payment_method | text | no | 'cash'::text |
| payment_status | text | no | 'pending'::text |
| order_status | text | no | 'pending'::text |
| loyalty_customer_id | integer | yes |  |
| loyalty_points_earned | integer | yes |  |
| notes | text | yes |  |
| created_at | timestamp with time zone | no | now() |
| updated_at | timestamp with time zone | no | now() |
| discount_amount | numeric | no | 0 |
| created_by | text | yes |  |
| backdated_at | timestamp without time zone | yes |  |
| vat_amount | numeric | yes | '0'::numeric |
| bill_type | text | yes |  |
| other_party_name | text | yes |  |
| other_party_pan | text | yes |  |
| non_taxable_amount | numeric | yes | '0'::numeric |
| invoice_number | text | yes |  |
| paid_at | timestamp without time zone | yes |  |
| paid_by | text | yes |  |
| vat_rate | numeric | yes |  |
| taxable_amount | numeric | yes |  |
| tax_invoice_no | text | yes |  |
| tax_invoice_at | timestamp without time zone | yes |  |
| is_nc | boolean | no | false |
| nc_person_name | text | yes |  |
| nc_reason | text | yes |  |
| loyalty_paid_basis | numeric | yes |  |
| converted_from_order_id | integer | yes |  |
| account_bill | boolean | no | false |
| room_stay_id | integer | yes |  |
| stay_charge | text | yes |  |
| breakfast_count | integer | yes |  |
| tax_invoice_kind | text | yes |  |

## payables_settings

Payables settings (default supplier credit days)

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no |  |
| opening_date | date | yes |  |
| updated_by | text | yes |  |
| updated_at | timestamp with time zone | yes |  |

## payroll_rules

Payroll rules (SSF, gratuity, festival, caps) with confirmation

Primary key: (code)

| Column | Type | Null | Default |
|---|---|---|---|
| code | text | no |  |
| label | text | no |  |
| value | numeric | yes |  |
| note | text | yes |  |
| set_by | text | no |  |
| updated_at | timestamp without time zone | no | now() |
| confirmed_by | text | yes |  |
| confirmed_at | timestamp without time zone | yes |  |

## payroll_runs

Monthly payroll runs: draft, approved, posted

Primary key: (id)
Unique: (bs_year, bs_month); btree (bs_year, bs_month)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('payroll_runs_id_seq'::regclass) |
| bs_year | integer | no |  |
| bs_month | integer | no |  |
| from_day | date | no |  |
| to_day | date | no |  |
| status | text | no | 'draft'::text |
| festival | boolean | no | false |
| journal | jsonb | yes |  |
| approved_by | text | yes |  |
| approved_at | timestamp without time zone | yes |  |
| note | text | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## payslips

Payslips per employee and month

Primary key: (id)
Unique: (run_id, employee_id); btree (run_id, employee_id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('payslips_id_seq'::regclass) |
| run_id | integer | no |  |
| employee_id | integer | no |  |
| department | text | no |  |
| days_in_month | integer | no |  |
| days_employed | numeric | no |  |
| unpaid_days | numeric | no | '0'::numeric |
| basic | numeric | no | '0'::numeric |
| earned_basic | numeric | no | '0'::numeric |
| allowances | numeric | no | '0'::numeric |
| ot_hours | numeric | no | '0'::numeric |
| ot_rate | numeric | no | '0'::numeric |
| ot_amount | numeric | no | '0'::numeric |
| festival | numeric | no | '0'::numeric |
| bonus | numeric | no | '0'::numeric |
| bonus_reason | text | yes |  |
| arrears | numeric | no | '0'::numeric |
| arrears_reason | text | yes |  |
| gross | numeric | no | '0'::numeric |
| taxable | numeric | no | '0'::numeric |
| ssf_employee | numeric | no | '0'::numeric |
| ssf_employer | numeric | no | '0'::numeric |
| gratuity | numeric | no | '0'::numeric |
| tds | numeric | no | '0'::numeric |
| advance_recovery | numeric | no | '0'::numeric |
| fine | numeric | no | '0'::numeric |
| fine_reason | text | yes |  |
| other_deduction | numeric | no | '0'::numeric |
| other_reason | text | yes |  |
| net | numeric | no | '0'::numeric |
| detail | jsonb | no | '{}'::jsonb |

## period_closes

Month closes and reopens

Primary key: (id)
Unique: btree (bs_year, bs_month) WHERE (status = 'closed'::text)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('period_closes_id_seq'::regclass) |
| bs_year | integer | no |  |
| bs_month | integer | no |  |
| from_day | date | no |  |
| to_day | date | no |  |
| status | text | no | 'closed'::text |
| note | text | yes |  |
| totals | text | yes |  |
| closed_by | text | no |  |
| closed_at | timestamp without time zone | no | now() |
| reopened_by | text | yes |  |
| reopened_at | timestamp without time zone | yes |  |
| reopen_reason | text | yes |  |

## posting_days

Each posted day: status (posted or locked), totals, acknowledged problems

Primary key: (day)

| Column | Type | Null | Default |
|---|---|---|---|
| day | date | no |  |
| status | text | no | 'posted'::text |
| entries | integer | no | 0 |
| totals | text | yes |  |
| problems | text | yes |  |
| note | text | yes |  |
| posted_by | text | no |  |
| posted_at | timestamp without time zone | no | now() |
| reopened_on | date | yes |  |

## purchase_bill_items

Items on a purchase bill

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('purchase_bill_items_id_seq'::regclass) |
| bill_id | integer | no |  |
| inventory_item_id | integer | no |  |
| item_name | text | no |  |
| department | text | no |  |
| quantity | numeric | no |  |
| unit | text | no |  |
| rate | numeric | no |  |
| amount | numeric | no |  |
| vat_amount | numeric | no | '0'::numeric |
| line_total | numeric | no |  |
| stock_before | numeric | no |  |
| stock_after | numeric | no |  |
| cost_before | numeric | yes |  |
| cost_after | numeric | no |  |
| set_last_purchase | boolean | no | true |
| last_price_before | numeric | yes |  |
| last_qty_before | numeric | yes |  |
| last_date_before | text | yes |  |
| last_supplier_before | text | yes |  |
| expense_id | integer | yes |  |

## purchase_bills

Supplier bills: number, date, PAN or VAT bill, taxable, VAT, TDS

Primary key: (id)
Unique: btree (pj_number); btree (supplier_pan, bill_number_key) WHERE (status = 'active'::text)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('purchase_bills_id_seq'::regclass) |
| pj_number | text | no |  |
| kind | text | no | 'purchase'::text |
| supplier_id | integer | no |  |
| supplier_name | text | no |  |
| supplier_pan | text | no |  |
| bill_number | text | no |  |
| bill_number_key | text | no |  |
| bill_date | date | no |  |
| terms | text | no |  |
| paid_via | text | yes |  |
| payment_reference | text | yes |  |
| paid_from_account | text | yes |  |
| credit_days | integer | no | 0 |
| due_date | date | no |  |
| cost_method | text | no | 'average'::text |
| subtotal | numeric | no |  |
| vat_amount | numeric | no | '0'::numeric |
| total | numeric | no |  |
| notes | text | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp with time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |
| bill_type | text | no | 'pan'::text |
| input_vat_claimed | boolean | no | false |

## qr_session_customers

Loyalty members signed in on a QR session

Primary key: (session_token)

| Column | Type | Null | Default |
|---|---|---|---|
| session_token | text | no |  |
| loyalty_customer_id | integer | no |  |
| verified_at | timestamp without time zone | no | now() |

## receipt_allocations

How each receipt is set against invoices

Primary key: (id)
Foreign keys: (receipt_id) REFERENCES customer_receipts(id); (order_id) REFERENCES orders(id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('receipt_allocations_id_seq'::regclass) |
| receipt_id | integer | no |  |
| order_id | integer | no |  |
| amount | numeric | no |  |
| created_by | text | yes |  |
| created_at | timestamp with time zone | no | now() |

## recipes

Ingredients and amounts per menu item

Primary key: (menu_item_id, inventory_item_id)
Unique: btree (menu_item_id, inventory_item_id)

| Column | Type | Null | Default |
|---|---|---|---|
| menu_item_id | integer | no |  |
| inventory_item_id | integer | no |  |
| quantity_required | numeric | no |  |
| waste_quantity | numeric | no | '0'::numeric |

## report_settings

Report header settings (business name, PAN, signature line)

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no |  |
| highlight_pct | numeric | no | '20'::numeric |
| highlight_min | numeric | no | '1000'::numeric |
| updated_by | text | no |  |
| updated_at | timestamp without time zone | no | now() |

## role_area_access

Older per-role page access (before bundles)

Primary key: (role, area)

| Column | Type | Null | Default |
|---|---|---|---|
| role | text | no |  |
| area | text | no |  |
| can_view | boolean | no |  |
| can_edit | boolean | no |  |
| updated_by | text | no |  |
| updated_at | timestamp with time zone | no | now() |

## role_bundles

Which bundles each role has

Primary key: (role, bundle_id)
Foreign keys: (bundle_id) REFERENCES access_bundles(id)

| Column | Type | Null | Default |
|---|---|---|---|
| role | text | no |  |
| bundle_id | integer | no |  |
| assigned_by | text | no |  |
| assigned_at | timestamp with time zone | no | now() |

## room_stays

Room stays charged from the café (older stay model)

Primary key: (id)
Foreign keys: (reservation_id) REFERENCES hotel_reservations(id)
Unique: btree (table_id) WHERE (status = 'open'::text)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('room_stays_id_seq'::regclass) |
| table_id | integer | no |  |
| customer_id | integer | no |  |
| adults | integer | no | 1 |
| children | integer | no | 0 |
| breakfast_included | boolean | no | true |
| check_in | date | no |  |
| check_out | date | no |  |
| status | text | no | 'open'::text |
| notes | text | yes |  |
| close_reason | text | yes |  |
| closed_by | text | yes |  |
| closed_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |
| reservation_id | integer | yes |  |

## salary_payments

Salary payments

Primary key: (id)
Unique: (voucher_no); btree (voucher_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('salary_payments_id_seq'::regclass) |
| voucher_no | text | no |  |
| run_id | integer | no |  |
| employee_id | integer | no |  |
| payment_date | date | no |  |
| amount | numeric | no |  |
| paid_via | text | no |  |
| bank_account | text | yes |  |
| reference | text | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## salary_structures

Salary structure per employee

Primary key: (id)
Unique: (employee_id, effective_from); btree (employee_id, effective_from)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('salary_structures_id_seq'::regclass) |
| employee_id | integer | no |  |
| effective_from | date | no |  |
| basic | numeric | no |  |
| allowances | jsonb | no | '[]'::jsonb |
| note | text | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## settlement_machines

Card machines and QR accounts settled

Primary key: (machine)

| Column | Type | Null | Default |
|---|---|---|---|
| machine | text | no |  |
| label | text | no |  |
| bank_account | text | no |  |
| fee_min_pct | numeric | yes |  |
| fee_max_pct | numeric | yes |  |
| active | boolean | no | true |
| collected_by | text | no | 'lhc'::text |

## settlement_settings

Card fee rates and settlement start date

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no |  |
| start_date | date | no |  |
| tolerance_amount | numeric | no | 0.50 |
| updated_by | text | yes |  |
| updated_at | timestamp with time zone | yes |  |

## settlements

Card and QR money reaching the bank, with the fee

Primary key: (id)
Unique: btree (machine, sales_day) WHERE (status = 'active'::text)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('settlements_id_seq'::regclass) |
| machine | text | no |  |
| sales_day | date | no |  |
| bank_account | text | no |  |
| bills | integer | no | 0 |
| gross | numeric | no |  |
| received | numeric | no |  |
| charge | numeric | no |  |
| charge_pct | numeric | no |  |
| settled_on | date | no |  |
| reference | text | no |  |
| note | text | yes |  |
| warning | text | yes |  |
| expense_id | integer | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp with time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |

## staff_advances

Staff advances and their recovery

Primary key: (id)
Unique: (voucher_no); btree (voucher_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('staff_advances_id_seq'::regclass) |
| voucher_no | text | yes |  |
| employee_id | integer | no |  |
| advance_date | date | no |  |
| amount | numeric | no |  |
| kind | text | no | 'advance'::text |
| paid_via | text | yes |  |
| bank_account | text | yes |  |
| reference | text | yes |  |
| instalment | numeric | no | '0'::numeric |
| reason | text | no |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## staff_shifts

Staff members and shifts

Primary key: (id)
Foreign keys: (user_id) REFERENCES users(id) ON DELETE CASCADE; (user_id) REFERENCES users(id) ON DELETE CASCADE
Unique: (user_id, day_of_week); btree (user_id, day_of_week)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('staff_shifts_id_seq'::regclass) |
| user_id | integer | no |  |
| day_of_week | integer | no |  |
| start_time | text | yes |  |
| end_time | text | yes |  |

## stay_events

History of each stay (insert-only)  **Insert-only** (trigger stay_events_insert_only).

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('stay_events_id_seq'::regclass) |
| stay_id | integer | no |  |
| event | text | no |  |
| detail | jsonb | no | '{}'::jsonb |
| user_name | text | no |  |
| created_at | timestamp without time zone | no | now() |

## supplier_payment_allocations

How each payment is set against bills

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('supplier_payment_allocations_id_seq'::regclass) |
| payment_id | integer | no |  |
| bill_id | integer | no |  |
| amount | numeric | no |  |
| created_by | text | yes |  |
| created_at | timestamp with time zone | no | now() |

## supplier_payments

Payments to suppliers (CV or PV)

Primary key: (id)
Unique: btree (voucher_no)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('supplier_payments_id_seq'::regclass) |
| voucher_no | text | no |  |
| voucher_type | text | no |  |
| supplier_id | integer | no |  |
| payment_date | date | no |  |
| paid_via | text | no |  |
| paid_from_account | text | yes |  |
| reference | text | yes |  |
| amount | numeric | no |  |
| notes | text | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp with time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |
| tds_type | text | yes |  |
| tds_rate | numeric | yes |  |
| tds_amount | numeric | no | '0'::numeric |

## suppliers

Suppliers with PAN and credit days

Primary key: (id)
Unique: btree (pan)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('suppliers_id_seq'::regclass) |
| name | text | no |  |
| pan | text | no |  |
| address | text | yes |  |
| phone | text | yes |  |
| contact_person | text | yes |  |
| credit_days | integer | no | 0 |
| notes | text | yes |  |
| supplier_type | text | no | 'goods'::text |
| active | boolean | no | true |
| created_by | text | no |  |
| created_at | timestamp with time zone | no | now() |
| updated_by | text | yes |  |
| updated_at | timestamp with time zone | yes |  |
| vat_registered | boolean | no | false |
| default_tds_type | text | yes |  |

## table_requests

Guest requests from a table (call waiter, bill)

Primary key: (id)
Foreign keys: (table_id) REFERENCES cafe_tables(id) ON DELETE CASCADE; (table_id) REFERENCES cafe_tables(id) ON DELETE CASCADE

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('table_requests_id_seq'::regclass) |
| table_id | integer | no |  |
| request_type | text | no |  |
| status | text | no | 'pending'::text |
| created_at | timestamp without time zone | no | now() |
| resolved_at | timestamp without time zone | yes |  |

## table_sessions

QR table sessions (a guest's phone at a table)

Primary key: (id)
Foreign keys: (table_id) REFERENCES cafe_tables(id) ON DELETE CASCADE; (table_id) REFERENCES cafe_tables(id) ON DELETE CASCADE
Unique: (session_token); btree (session_token)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('table_sessions_id_seq'::regclass) |
| table_id | integer | no |  |
| session_token | text | no |  |
| started_at | timestamp without time zone | no | now() |
| last_activity_at | timestamp without time zone | no | now() |
| expires_at | timestamp without time zone | yes |  |
| table_opened_at | text | yes |  |

## tax_payments

VAT and TDS deposits made to the IRD

Primary key: (id)
Unique: (voucher_no); btree (voucher_no); btree (bs_year, bs_month) WHERE ((kind = 'vat_payment'::text) AND (status = 'active'::text))

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('tax_payments_id_seq'::regclass) |
| voucher_no | text | no |  |
| kind | text | no |  |
| bs_year | integer | no |  |
| bs_month | integer | no |  |
| payment_date | date | no |  |
| amount | numeric | no |  |
| vat_output | numeric | yes |  |
| vat_input | numeric | yes |  |
| bank_account | text | no |  |
| reference | text | yes |  |
| notes | text | yes |  |
| status | text | no | 'active'::text |
| void_reason | text | yes |  |
| voided_by | text | yes |  |
| voided_at | timestamp without time zone | yes |  |
| created_by | text | no |  |
| created_at | timestamp without time zone | no | now() |

## tax_rates

VAT rate(s) with their confirmation

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('tax_rates_id_seq'::regclass) |
| tax | text | no |  |
| rate | numeric | no |  |
| effective_from | date | yes |  |
| effective_to | date | yes |  |
| note | text | yes |  |
| set_by | text | no |  |
| updated_at | timestamp without time zone | no | now() |
| confirmed_by | text | yes |  |
| confirmed_at | timestamp without time zone | yes |  |

## tds_types

TDS types and rates with their confirmation

Primary key: (id)
Unique: (code); btree (code)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('tds_types_id_seq'::regclass) |
| code | text | no |  |
| label | text | no |  |
| rate | numeric | no |  |
| threshold | numeric | yes |  |
| act_section | text | yes |  |
| payee_kind | text | no | 'supplier'::text |
| effective_from | date | yes |  |
| effective_to | date | yes |  |
| active | boolean | no | true |
| note | text | yes |  |
| set_by | text | no |  |
| updated_at | timestamp without time zone | no | now() |
| confirmed_by | text | yes |  |
| confirmed_at | timestamp without time zone | yes |  |

## users

Logins: username, password hash, role, token version

Primary key: (id)
Unique: (username); btree (username)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('users_id_seq'::regclass) |
| username | text | no |  |
| password_hash | text | no |  |
| role | text | no | 'staff'::text |
| created_at | timestamp with time zone | no | now() |
| token_version | integer | no | 0 |

## voucher_sequences

Gap-free number series for vouchers (RV, CV, PV, JV, CN, DN, FI ...)

Primary key: (voucher_type, fiscal_year)

| Column | Type | Null | Default |
|---|---|---|---|
| voucher_type | text | no |  |
| fiscal_year | text | no |  |
| prefix | text | no |  |
| last_number | integer | no | 0 |

## waste_logs

Waste entries with reason

Primary key: (id)

| Column | Type | Null | Default |
|---|---|---|---|
| id | integer | no | nextval('waste_logs_id_seq'::regclass) |
| inventory_item_id | integer | yes |  |
| menu_item_id | integer | yes |  |
| item_name | text | no |  |
| quantity | numeric | no |  |
| unit | text | no |  |
| reason | text | no |  |
| waste_value | numeric | yes | '0'::numeric |
| changed_by | text | yes | 'staff'::text |
| created_at | timestamp without time zone | no | now() |
| equipment_item_id | integer | yes |  |
| department | text | no | 'kitchen'::text |
| order_id | integer | yes |  |
| kot_number | integer | yes |  |
