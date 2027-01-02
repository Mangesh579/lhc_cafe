// Page access (owner, 2026-12-02; plan approved with the recommended answers). The admin sets, per role, which areas each
// role may view and edit (Users > Page access). This file is the single list of areas, their defaults (exactly the access
// the code gave before the grid: fixtures/access-baseline.json proves it) and the map of every API route to its area.
//   area      the grid decides (View for reading, Edit for changing; Edit includes View)
//   fixed     the handler decides, as before; not in the grid (salaries, voids and reversals, the VAT switches, month close
//             and reopen, users, reprints, credit notes, cost and profit, admin-only actions, hotel overrides...)
//   signedIn  any active login (reception and housekeeping stay confined to their screens by authenticate)
// Step 3 (owner's answer 1b): the routes that were open to every café role although only some roles have their screen are
// now under their page. Reads used by several pages list each of them; the accountant keeps every read the Order Log,
// Receivables and Inventory use, and no longer creates or changes orders, table requests, loyalty customers or staff records.
// The admin always passes. A route missing from the map is refused for everyone but the admin (and a test fails).
import DEPS from "./access-deps.json";
import { sql, type SQL } from "drizzle-orm";
import { db, roleAreaAccessTable, accessBundlesTable, accessBundleAreasTable, accessBundleActionsTable, accessBundleVersionsTable, roleBundlesTable, rolesTable } from "@workspace/db";

export type Level = "view" | "edit";
// Build 11 (owner, 2026-12-20): actions per page. Edit = Add + Change (the everyday work). Every other action is separate and
// never comes with Edit. `same`: actions Edit included before Build 11 (deleting, printing): their default roles are the
// area's edit roles, and migration 062 gives them to every bundle that had Edit, so nothing changes. `acts`: actions that
// only some roles had (default roles listed; [] = only the admin until the owner ticks it in a bundle).
export type AreaDef = { key: string; label: string; group: string; levels: Level[]; view: string[]; edit: string[]; hint?: string; same?: string[]; acts?: Record<string, string[]>; since?: Record<string, string>; fromRoles?: boolean };
export const ACTIONS: Record<string, { label: string; description: string }> = {
  view: { label: "View", description: "Open and read the page." },
  add: { label: "Add", description: "Add new records on this page." },
  change: { label: "Change", description: "Change records and do the page's everyday work." },
  delete: { label: "Delete", description: "Remove records for good." },
  approve: { label: "Approve", description: "Approve or reject what others send for approval." },
  export: { label: "Export", description: "Download the page's lists." },
  print: { label: "Print", description: "Print the page's documents. Reprinting one that was printed before follows Bill reprints." },
  see_costs: { label: "See costs", description: "See cost prices and profit." },
  override: { label: "Override", description: "Go past the page's usual checks, with a reason." },
  // page-specific (Build 11, stage 3)
  stock_direct_adjust: { label: "Change stock directly", description: "Set the stock without sending a request for approval (otherwise a change waits for approval)." },
  pos_item_discount: { label: "Give item discounts", description: "Give a discount on one item of a bill when it is paid (Rs or %), with a reason." },
  pos_bill_discount: { label: "Give bill discounts", description: "Give a discount on the whole bill when it is paid (Rs or %), with a reason. Before 2026-12-27 every login that could change orders could do it." },
  pos_remove_item: { label: "Remove items from an unpaid bill", description: "Take an item (or part of its quantity) off an unpaid bill, with a reason; it says whether the item was already made." },
  pos_last_item: { label: "Take the last item off a KOT", description: "Remove the last item of a KOT (otherwise the KOT is cancelled as a whole)." },
  pos_cancel_kot: { label: "Cancel a KOT", description: "Cancel a whole KOT of an unpaid bill with more than one KOT; its stock goes back." },
  purchase_approve: { label: "Approve purchase-bill requests", description: "Approve or reject a purchase bill a kitchen or drinks role sent for approval (a bill with kitchen and drinks ingredients needs this on both). Separate from Approve, which is for stock requests and counts." },
  gl_reverse: { label: "Reverse a journal entry", description: "Post a reversing entry for a posted journal entry, with a reason; the original stays." },
  costing_setup: { label: "Set up costing", description: "Change operating-cost resources, profiles and settings (the Operating costs tab)." },
  payroll_approve: { label: "Approve the payroll", description: "Approve or reopen a month's payroll, or mark a month with no payroll. Flagged: it decides what every employee is paid; given to no one by default." },
  loyalty_points: { label: "Adjust points", description: "Add or take off a member's points by hand, with a reason." },
  loyalty_rewards: { label: "Reward levels", description: "Add or change the loyalty reward levels (points and the free item)." },
  events_setup: { label: "Rewards and rules", description: "Add or change the events rewards, the rules and the steps the QR page shows." },
  extra_bed: { label: "Allow an extra bed", description: "Allow an extra bed on a booking (one guest over the room type's pax)." },
  rate_override: { label: "Change a direct or walk-in rate", description: "Price a direct or walk-in booking at a rate other than the rate table's." },
  hotel_discount: { label: "Discounts and reversing a folio line", description: "Give a discount on a folio or reverse a charge on it." },
  late_charge: { label: "Charges after check-out", description: "Add a charge or a discount after the guest has checked out, with a reason." },
  owed_by: { label: "Record who owes the balance", description: "Record a balance as owed by a company, agency or other payer before check-out." },
  counter_sale: { label: "Counter sales", description: "Record a hotel counter sale (souvenirs and the like) for people who are not guests." },
  commission_manual: { label: "Enter a commission by hand", description: "Type in an OTA or agency commission that no settlement recorded." },
  charge_vat_mark: { label: "Mark all charge items as + VAT", description: "The one-time switch of every charge item to + VAT, refused once a tax invoice exists." },
  sheet_import: { label: "Import the bookings sheet", description: "Upload, check and confirm the old bookings sheet." },
  school_discount: { label: "Discount or scholarship at admission", description: "Give a discount or a scholarship on a new admission, with a reason. A discount after admission is a credit note and stays the admin's." },
  school_batch_dates: { label: "Change a started batch's dates", description: "Change the start or end date of a batch that has already started, with a reason." },
  payroll_staff: { label: "Employees and salaries", description: "Add or change an employee, set a salary or correct a mistyped one." },
  payroll_fine: { label: "Set a fine", description: "Set or change a fine on a payslip, with a reason." },
  receipt_tds: { label: "Record TDS a customer withheld", description: "Enter on a cash or bank receipt the TDS the customer withheld, with its certificate." },
  owner_money: { label: "Money sections", description: "Banks, what is owed to and by LHC, room income, the profit estimate and the posting and tax reminders." },
  owner_school: { label: "School section", description: "Course fees due and collected, and the fees-overdue reminder." },
  staff_others: { label: "Comments for others", description: "Write or delete an attendance comment on another person's record." },
  staff_shifts: { label: "Set shift schedules", description: "Set the weekly shift schedule of any staff member." },
  collect_after_checkout: { label: "Change who collects after check-out", description: "Change who collects (the hotel or the OTA) on a checked-out booking, with a reason, while no settlement is recorded." },
  setup_remove: { label: "Remove a rate or mapping for good", description: "Remove a mistaken rate or channel room mapping for good, with a reason (Delete only deactivates it; the history keeps the old row)." },
  room_out_of_order: { label: "Out of order", description: "Put a room out of order (with a reason) or back in use." },
  profit_daily: { label: "Daily profit report", description: "Read the profit of each day (paid orders, before VAT and card charges, less credit notes)." },
  profit_recalc: { label: "Recalculate costs", description: "Give orders that have no complete cost a cost at today's ingredient prices (marked as estimates)." },
  cost_set: { label: "Set the cost per unit", description: "Type an ingredient's cost per unit when adding or editing it (a purchase bill sets it otherwise)." },
  menu_retire: { label: "Retire and bring back", description: "Take a sold item off the menu with a replacement item and a reason, and bring a retired item back." },
  // Build 13 Part A (owner, 2026-12-21)
  drawer_close: { label: "Close the drawer at the end of the day", description: "Count the drawer at the end of the day, give the reason for a difference and close the day. Opening, payouts and other movements are Add; reopening a closed day stays the admin's." },
  cash_voucher_add: { label: "Record a purchase without a bill", description: "Enter a purchase paid from petty cash where the seller gave no bill (a cash voucher, CV). It adds stock like a bill but is not a tax document: no PAN, no VAT." },
  // bill-corrections (owner, 2026-12-25): no built-in role holds it, so by default only the admin corrects a saved bill
  bill_correct: { label: "Correct purchase bills", description: "Correct a saved purchase bill or cash voucher (its items, quantities, prices, supplier and date) with a reason, while its day is not locked and its VAT month is not filed. Stock, cost, price history and the ledger follow; the bill keeps a history of every correction." },
  // sulimha-purchase-correct (owner, 2026-12-29): the admin and the accountant by default
  sulimha_bill_correct: { label: "Correct a Sulimha purchase bill", description: "Replace a saved Sulimha purchase bill with a corrected one, with a reason, while the VAT return that claims it is not filed and it has no active debit note. The old bill stays in the list, marked as replaced." },
  // sulimha-journal (owner, 2026-12-29): the admin and the accountant by default
  payment_method_change: { label: "Change a payment method", description: "Correct how a paid bill was paid (cash, QR or card machine) in the Order Log, with a reason. Never the amount, never to or from credit." },
  sulimha_journal: { label: "Post a Sulimha journal", description: "Type a journal voucher into Sulimha's own books, and reverse one typed there, with a reason. A posted journal is never edited or deleted." },
  cash_voucher_review: { label: "Review purchases without a bill", description: "Tick a cash voucher as reviewed by the accountant in the monthly list of purchases without a bill." },
  // Build 15 (owner, 2026-12-21): the last hotel and Owner page rules that tested a role's name
  housekeeping_update: { label: "Start, finish and mark rooms ready", description: "Press Start, Done and Ready on a room's cleaning (Dirty, Cleaning, Cleaned, Ready)." },
  checkout_open_requests: { label: "Check out with service requests open", description: "Close an old Room Stays stay while a requested charge or room service is still open, with a reason (kept in the booking's history)." },
  owner_reminders: { label: "Drawer and stock reminders", description: "The reminders of drawer days not closed or with a difference, and of ingredients below their minimum. Each also needs View on the Cash Drawer or on a stock page." },
  ingredients_move: { label: "Move to the other department", description: "Move an ingredient between kitchen and drinks (only before LHC's first posted day). Needs this on both departments." },
  // 080 (owner, 2026-12-28): two real permissions on Sulimha's accounts, given or taken away per role like any other
  vat_filing_void: { label: "Void a VAT filing", description: "Void Sulimha's latest VAT filing, with a reason. Its month opens again; the filing stays in the history. It does not change anything on IRD's portal. Given to no one but the admin by default." },
  vat_filing_correct: { label: "Correct a VAT filing's record", description: "Correct the day, acknowledgement number, fees or payment of a filed Sulimha VAT return, with a reason. The VAT figures never change and the month stays closed." },
  // 085 (owner, 2027-01-02): a reprint of a numbered bill, receipt or voucher needs reprint_direct, or the approval of that one bill
  reprint_request: { label: "Request a bill reprint", description: "Ask the admin for a copy of a bill that was printed before, with a reason. It prints only after the request is approved." },
  reprint_direct: { label: "Reprint without approval", description: "Reprint a bill, receipt or voucher of a page the role can open, without asking. Every copy is numbered and logged." },
  reprint_approve: { label: "Approve bill reprints", description: "See every reprint request and approve or reject it. Never one's own." },
};
export const ACTION_ORDER = Object.keys(ACTIONS);
// the actions Page access and the access list mark "sensitive" (Build 15: one list, was the web's)
export const SENSITIVE_ACTIONS = ["delete", "approve", "see_costs", "override", "payroll_approve", "purchase_approve", "gl_reverse", "checkout_open_requests", "bill_correct", "vat_filing_void", "sulimha_bill_correct", "sulimha_journal", "payment_method_change", "reprint_direct", "reprint_approve"];

// roles other than the admin; the admin always has everything
export const GRID_ROLES = ["accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"] as const;
const AC = "accountant", S = "supervisor", ST = "staff", HC = "head_chef", HB = "head_barista", R = "reception", HK = "housekeeping";
const CAFE = [AC, S, ST, HC, HB];

export const AREAS: AreaDef[] = [
  { key: "owner", label: "Owner page", group: "Today", levels: ["view"], view: [AC, S, HB], edit: [], hint: "The backup and the removals of the day stay the admin's. The hotel calendar-sync reminders follow Override on Hotel bookings.", acts: { owner_money: [AC], owner_school: [AC, HB], owner_reminders: [AC, S] }, since: { owner_money: "2026-12-20", owner_school: "2026-12-20", owner_reminders: "2026-12-21" } },
  { key: "dashboard", label: "Dashboard", group: "Today", levels: ["view"], view: CAFE, edit: [] },
  { key: "pos", label: "POS and Active Orders", group: "Today", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB], acts: { pos_remove_item: [S, HB], pos_last_item: [], pos_cancel_kot: [], pos_item_discount: [S], pos_bill_discount: [S, ST, HC, HB] }, since: { pos_remove_item: "2026-12-20", pos_last_item: "2026-12-20", pos_cancel_kot: "2026-12-20", pos_item_discount: "2026-12-27", pos_bill_discount: "2026-12-27" } },
  { key: "order_log", label: "Order Log", group: "Today", levels: ["view"], view: CAFE, edit: [], acts: { see_costs: [AC], profit_daily: [], profit_recalc: [], payment_method_change: [] }, since: { see_costs: "2026-12-20", profit_daily: "2026-12-20", profit_recalc: "2026-12-20", payment_method_change: "2027-01-02" } },
  // Build 13 A3: closing the day was Change; it is its own action, held by the same roles (migration 064 gives it to custom bundles that had Edit or Change)
  { key: "cash_drawer", label: "Cash Drawer", group: "Today", levels: ["view", "edit"], view: [AC, S, HB], edit: [AC, S, HB], acts: { drawer_close: [AC, S, HB] }, since: { drawer_close: "2026-12-21" } },
  { key: "hotel_rooms", label: "Hotel: rooms and stay history (read)", group: "Hotel", levels: ["view"], view: [AC, S, ST, HC, HB, R], edit: [], acts: { see_costs: [AC] }, since: { see_costs: "2026-12-20" } },
  { key: "hotel_desk", label: "Hotel: bookings, check-in and check-out", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [S, R], hint: "Change includes renaming the guest and changing the channel before a bill is issued; after a bill only the admin renames.", acts: { override: [S], extra_bed: [], rate_override: [], collect_after_checkout: [], checkout_open_requests: [] }, since: { override: "2026-12-20", extra_bed: "2026-12-20", rate_override: "2026-12-20", collect_after_checkout: "2026-12-20", checkout_open_requests: "2026-12-21" } },
  { key: "housekeeping", label: "Hotel: housekeeping", group: "Hotel", levels: ["view"], view: [AC, S, R, HK], edit: [], acts: { housekeeping_update: [S, R, HK] }, since: { housekeeping_update: "2026-12-21" } },
  { key: "hotel_money", label: "Hotel: folio, payments and invoices", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [AC, S, R], same: ["print"], acts: { hotel_discount: [AC, S], late_charge: [], owed_by: [], counter_sale: [R] }, since: { hotel_discount: "2026-12-20", late_charge: "2026-12-20", owed_by: "2026-12-20", counter_sale: "2026-12-20" } },
  { key: "hotel_platform", label: "Hotel: platform receivables, settlements and commissions", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [AC], hint: "Voids stay with the admin and the accountant.", same: ["print"], acts: { commission_manual: [AC] }, since: { commission_manual: "2026-12-20" } },
  { key: "hotel_books", label: "Hotel: Accounts (Sulimha's books)", group: "Hotel", levels: ["view", "edit"], view: [AC], edit: [AC], hint: "Sulimha Durbar's own books, separate from LHC's. Voids, the chart approval and chart decisions stay fixed rules. Sulimha's VAT return filing and its checklist are the admin's and the accountant's (locked); voiding a filing and correcting its record are ticked here.", same: ["delete"], acts: { export: [AC], print: [AC], vat_filing_void: [], vat_filing_correct: [AC], sulimha_bill_correct: [AC], sulimha_journal: [AC] }, since: { export: "2026-12-21", print: "2026-12-21", vat_filing_void: "2026-12-29", vat_filing_correct: "2026-12-29", sulimha_bill_correct: "2026-12-29", sulimha_journal: "2026-12-29" } },
  { key: "hotel_refunds", label: "Hotel: refunds and kept deposits", group: "Hotel", levels: ["edit"], view: [], edit: [S] },
  { key: "hotel_setup", label: "Hotel: settings, rates, channels, charges, blocks", group: "Hotel", levels: ["edit"], view: [], edit: [], hint: "Sulimha's VAT switch stays the admin's.", same: ["delete"], acts: { charge_vat_mark: [], sheet_import: [], setup_remove: [], room_out_of_order: [] }, since: { charge_vat_mark: "2026-12-20", sheet_import: "2026-12-20", setup_remove: "2026-12-20", room_out_of_order: "2026-12-20" } },
  { key: "usd_rate", label: "Hotel: USD rate", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [AC] },
  { key: "sulimha_registers", label: "Hotel: Sulimha registers", group: "Hotel", levels: ["view"], view: [AC], edit: [] },
  { key: "menu", label: "Menu (items, recipes, categories)", group: "Stock & menu", levels: ["view", "edit"], view: [S], edit: [S], same: ["delete"], acts: { menu_retire: [], see_costs: [] }, since: { menu_retire: "2026-12-20", see_costs: "2026-12-20" } },
  // Build 10 (phase 1 of finer access): kitchen and drinks stock are separate areas, so any role can be given either side.
  // The defaults are the old ones: every café role views, counts and requests both; the supervisor adds and edits both, the
  // head chef the kitchen's and the head barista the drinks' (the old fixed department rule, now in the grid).
  { key: "stock_kitchen", label: "Kitchen stock: view, stock counts, stock requests", group: "Stock & menu", levels: ["view", "edit"], view: CAFE, edit: CAFE, hint: "Everyday work here is counts and stock requests. Adding and editing kitchen ingredients is its own line below.", acts: { approve: [], stock_direct_adjust: [], purchase_approve: [AC, S], see_costs: [AC] }, since: { approve: "2026-12-20", stock_direct_adjust: "2026-12-20", purchase_approve: "2026-12-20", see_costs: "2026-12-20" } },
  { key: "stock_drinks", label: "Drinks stock: view, stock counts, stock requests", group: "Stock & menu", levels: ["view", "edit"], view: CAFE, edit: CAFE, hint: "Everyday work here is counts and stock requests. Adding and editing drinks ingredients is its own line below.", acts: { approve: [], stock_direct_adjust: [], purchase_approve: [AC, S], see_costs: [AC] }, since: { approve: "2026-12-20", stock_direct_adjust: "2026-12-20", purchase_approve: "2026-12-20", see_costs: "2026-12-20" } },
  { key: "ingredients_kitchen", label: "Kitchen ingredients, waste and equipment: add and edit", group: "Stock & menu", levels: ["edit"], view: [], edit: [S, HC], hint: "Give it with Kitchen stock, so the list shows.", acts: { delete: [], ingredients_move: [], cost_set: [] }, since: { delete: "2026-12-20", ingredients_move: "2026-12-20", cost_set: "2026-12-20" } },
  { key: "ingredients_drinks", label: "Drinks ingredients, waste and equipment: add and edit", group: "Stock & menu", levels: ["edit"], view: [], edit: [S, HB], hint: "Give it with Drinks stock, so the list shows.", acts: { delete: [], ingredients_move: [], cost_set: [] }, since: { delete: "2026-12-20", ingredients_move: "2026-12-20", cost_set: "2026-12-20" } },
  { key: "tables", label: "Tables", group: "Stock & menu", levels: ["view", "edit"], view: [S], edit: [S], same: ["delete"] },
  { key: "suppliers", label: "Suppliers and ingredient links", group: "Stock & menu", levels: ["view", "edit"], view: [AC, S, HC, HB], edit: [AC], same: ["delete"] },
  // Build 13 A2: a purchase without a bill (cash voucher): added by whoever enters bills (kitchen and drinks roles send it for approval, as a bill), reviewed by the accountant
  { key: "purchases", label: "Purchase bills, supplier payments, debit notes", group: "Stock & menu", levels: ["view", "edit"], view: [AC], edit: [AC], acts: { cash_voucher_add: [AC], cash_voucher_review: [AC], bill_correct: [] }, since: { cash_voucher_add: "2026-12-21", cash_voucher_review: "2026-12-21", bill_correct: "2026-12-25" } },
  { key: "loyalty", label: "Loyalty customers", group: "People & school", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB], acts: { loyalty_points: [], loyalty_rewards: [] }, since: { loyalty_points: "2026-12-20", loyalty_rewards: "2026-12-20" } },
  { key: "events", label: "Events rewards (social posts)", group: "People & school", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB], hint: "Verify a guest's post and give the reward on a bill. Voiding a claim stays the admin's.", acts: { events_setup: [] }, since: { events_setup: "2026-12-20" } },
  { key: "customer_phones", label: "Customer phone numbers in searches", group: "People & school", levels: ["view"], view: [AC, S, HB], edit: [], fromRoles: true, hint: "The customer search of the till, Receivables, School and Chart of Accounts shows phone numbers only with this. Who may search stays fixed." },
  { key: "customer_records", label: "Archive, promote or delete customers", group: "People & school", levels: ["edit"], view: [], edit: [S], same: ["delete"] },
  { key: "school", label: "School: students and enrolments", group: "People & school", levels: ["view", "edit"], view: [AC, S, HB], edit: [S, HB], acts: { school_discount: [] }, since: { school_discount: "2026-12-20" } },
  { key: "school_setup", label: "School: courses and batches", group: "People & school", levels: ["edit"], view: [], edit: [HB], acts: { school_batch_dates: [] }, since: { school_batch_dates: "2026-12-20" } },
  { key: "school_reports", label: "School: fee reports", group: "People & school", levels: ["view"], view: [AC, HB], edit: [], acts: { export: [AC, HB] }, since: { export: "2026-12-20" } },
  { key: "staff", label: "Staff: attendance and comments", group: "People & school", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB], same: ["delete"] },
  { key: "shifts", label: "Staff: members list", group: "People & school", levels: ["view"], view: [S], edit: [], hint: "View shows everyone's attendance, comments and shifts (otherwise a person sees only their own).", acts: { staff_others: [], staff_shifts: [] }, since: { staff_others: "2026-12-20", staff_shifts: "2026-12-20" } },
  // Build 11: Payroll was a list of roles (the admin and the accountant); now a page. fromRoles: 062 (newarea062) keeps it for those roles on custom bundles
  { key: "payroll", label: "Payroll: employees, payslips, payments", group: "People & school", levels: ["view", "edit"], view: [AC], edit: [AC], fromRoles: true, acts: { payroll_approve: [], payroll_staff: [], payroll_fine: [] }, since: { payroll_approve: "2026-12-20", payroll_staff: "2026-12-20", payroll_fine: "2026-12-20" } },
  { key: "expenses", label: "Expenses", group: "Money", levels: ["view", "edit"], view: [AC], edit: [AC], same: ["delete"], acts: { see_costs: [AC], costing_setup: [AC] }, since: { see_costs: "2026-12-20", costing_setup: "2026-12-20" } },
  { key: "ledgers", label: "Ledgers", group: "Money", levels: ["view"], view: [AC, S], edit: [] },
  { key: "receivables", label: "Receivables and receipts", group: "Money", levels: ["view", "edit"], view: [AC, S, HB], edit: [AC, S, HB], acts: { receipt_tds: [AC] }, since: { receipt_tds: "2026-12-20" } },
  { key: "credit_control", label: "Receivables: PAN, terms and settings", group: "Money", levels: ["edit"], view: [], edit: [AC] },
  { key: "settlements", label: "Settlements", group: "Money", levels: ["view", "edit"], view: [AC, S], edit: [AC] },
  { key: "accounts", label: "Accounting: accounts, journals, posting", group: "Money", levels: ["view", "edit"], view: [AC], edit: [AC], same: ["delete", "gl_reverse"], since: { gl_reverse: "2026-12-20" } },
  { key: "reports", label: "Reports", group: "Money", levels: ["view"], view: [AC], edit: [] },
  { key: "taxes", label: "VAT and TDS payments", group: "Money", levels: ["view", "edit"], view: [AC], edit: [AC] },
  // help-tickets (owner, 2026-12-25; migration 077): the board of questions sent with Ask admin. No built-in role: the admin. Asking is
  // open to every login (signedIn); an answer is words only and never changes access.
  { key: "tickets", label: "Help requests (Ask admin): see, answer and close", group: "Today", levels: ["view", "edit"], view: [], edit: [], hint: "Anyone can ask the admin from any page; this is the board where questions are answered. An answer never changes what a role can do: access stays in Users > Page access, the admin's." },
  // accountant-board (owner, 2026-12-29; migration 081): "See accountant questions" is View, "Edit accountant questions" is Edit
  { key: "accountant_questions", label: "Accountant questions: see them (View), edit them (Edit)", group: "Money", levels: ["view", "edit"], view: [AC], edit: [], hint: "View: read the questions for the accountant and download the sheet. Edit: add, change, reorder, retire and answer them, and choose the next sheet." },
  // reprint-approval (owner, 2027-01-02; migration 085): every role asks; the admin reprints directly and approves, as the only one before
  { key: "reprints", label: "Bill reprints: ask, approve, reprint", group: "Today", levels: ["view"], view: [...GRID_ROLES], edit: [], hint: "View: see one's own requests. A person asks only for a bill they can open, and prints only that bill once it is approved.", acts: { reprint_request: [...GRID_ROLES], reprint_direct: [], reprint_approve: [] }, since: { reprint_request: "2027-01-02", reprint_direct: "2027-01-02", reprint_approve: "2027-01-02" } },
];
export const AREA = new Map(AREAS.map(a => [a.key, a]));

// Fixed in code (owner's answer 3): shown on the screen, never in the grid
// Build 11 round 3: only what is still decided by role name outside the locked list (everything else is a page action)
export const FIXED_RULES = [
  "Reception and housekeeping work only on their hotel screens",
  "Who may search customers by name (the till, Receivables, Stays, School, Chart of Accounts): every role but the head chef; a role of your own, when it can open one of those pages",
  // Build 15: Start, Done and Ready, and the Owner page's reminders, are page actions now (Housekeeping; Owner page; Override on
  // Hotel bookings)
  "The Owner page's backup and removals of the day: the admin",
  "Renaming a hotel guest once a bill is issued, and closing an old Room Stays stay with extras owed: the admin",
];

// Build 11, design point 4 (docs/access-roadmap.md 2.4): always the admin's, never an action, never in a bundle. The screen
// shows this list with the reasons. The tax-compliance locks follow IRD's rules; the others protect access itself.
// pages: where the screen shows the item, under "Always the admin's"
export const LOCKED: { what: string; why: string; pages: string[] }[] = [
  { what: "Users, bundles and roles, and the rule that one admin always remains", why: "Whoever changes access could give themselves everything.", pages: [] },
  { what: "The IRD officer's login and what it opens", why: "The tax office's read-only access is set by the app, not by a bundle.", pages: ["sulimha_registers"] },
  { what: "Both VAT switches, the VAT number and date, the abbreviated-invoice limit, the ledger start date, Sulimha's go-live date and VAT registration day", why: "Tax settings: a wrong change affects every bill from then on.", pages: ["accounts", "taxes", "hotel_setup"] },
  { what: "Credit notes, voids and reversals, cancelling or moving an invoice, cancelling a paid bill", why: "Tax rule: a paid bill is never changed, only corrected, with a reason. Today credit notes and voids are the admin's and the accountant's (a few voids the admin's alone, and a supervisor may cancel a paid bill of the same day); no bundle changes who does them, with two exceptions: voiding a Sulimha VAT filing and correcting its record are ticked on its accounts page, and correcting how a paid bill was paid (never its amount) on the Order Log.", pages: ["pos", "order_log", "receivables", "purchases", "expenses", "settlements", "taxes", "cash_drawer", "hotel_money", "hotel_platform", "hotel_books", "school", "accounts"] },
  { what: "Filing Sulimha's VAT return and ticking its checklist (Sales book uploaded, Purchase book uploaded)", why: "A filed return is final: its month becomes read-only. The admin and the accountant, by name.", pages: ["hotel_books"] },
  { what: "The print log of reprints", why: "Tax rule: every copy of a bill is numbered and recorded, and no one changes the log. Who may reprint is ticked under Bill reprints.", pages: ["pos", "order_log", "hotel_money"] },
  { what: "Month close and reopen, reopening a posted day or a drawer day, confirming and reopening opening balances", why: "Closed books stay closed unless the admin reopens them, with a reason.", pages: ["accounts", "cash_drawer", "hotel_books"] },
  { what: "Backups and the data export", why: "They hold all of the café's data.", pages: [] },
  { what: "Who did what (Users > Activity)", why: "The log shows everyone's work, including the people who could change access: only the admin reads it.", pages: [] },
];

// Build 11: each area route names its action (any listed area with that action opens it)
export type Spec = { areas: string[]; action: string } | "fixed" | "signedIn";
const act = (action: string) => (...areas: string[]): Spec => ({ areas, action });
const v = act("view"), a = act("add"), c = act("change"), d = act("delete"), p = act("print");
// the level a route needs in the old two-level terms (access-deps.json, the suggestions): view, or edit for any other action
export const specLevel = (s: { action: string }): Level => (s.action === "view" ? "view" : "edit");
// Build 10: a stock route opens with either department's area; the handler then keeps the role to its department(s)
const STOCK_VIEW = ["stock_kitchen", "stock_drinks"], ING = ["ingredients_kitchen", "ingredients_drinks"];

// Every API route ("METHOD /express/path") and its rule. A read that another page's screens need just to show themselves
// (a supplier list on Inventory, the TDS types on Expenses) lists that page's area too (owner, 2026-12-03, least
// privilege: the list, not the whole page); a feature of another page (taking a payment, credit terms) does not, and is
// suggested in Users > Page access instead.
export const ROUTE_ACCESS: Record<string, Spec> = {
  // auth and system
  "GET /auth/me": "signedIn", "GET /healthz": "signedIn", "GET /speed/ping": "signedIn",
  // help-tickets (077): asking and reading one's own questions is for every login; the board is "Help requests"
  "POST /help-tickets": "signedIn", "GET /help-tickets/mine": "signedIn", "POST /help-tickets/seen": "signedIn", "GET /help-tickets/signal": "signedIn",
  // accountant-board (081): the questions for the accountant
  "GET /accountant-questions": v("accountant_questions"), "GET /accountant-questions/:id/history": v("accountant_questions"), "GET /accountant-questions/export/:what": v("accountant_questions"),
  "POST /accountant-questions": a("accountant_questions"), "PATCH /accountant-questions/:id": c("accountant_questions"), "POST /accountant-questions/:id/answer": c("accountant_questions"),
  "POST /accountant-questions/:id/move": c("accountant_questions"), "POST /accountant-questions/:id/retire": c("accountant_questions"), "POST /accountant-questions/:id/restore": c("accountant_questions"),
  // reprint-approval (085): one's own requests, and the approver's list
  "POST /reprint-requests": act("reprint_request")("reprints"), "GET /reprint-requests/mine": v("reprints"), "POST /reprint-requests/:id/cancel": v("reprints"),
  "GET /reprint-requests": act("reprint_approve")("reprints"), "POST /reprint-requests/:id/approve": act("reprint_approve")("reprints"), "POST /reprint-requests/:id/reject": act("reprint_approve")("reprints"),
  "GET /help-tickets": v("tickets"), "POST /help-tickets/:id/answer": c("tickets"), "POST /help-tickets/:id/close": c("tickets"),
  // Build 12: Users > Activity, the admin's only (LOCKED below)
  "GET /activity/people": "fixed", "GET /activity/pages": "fixed", "GET /activity/lines": "fixed", "GET /activity/lines/:key": "fixed", "GET /activity/download": "fixed",
  "GET /auth/users": "fixed", "POST /auth/users": "fixed", "PATCH /auth/users/:id": "fixed", "DELETE /auth/users/:id": "fixed", "POST /auth/users/:id/reset-password": "fixed", "POST /auth/users/:id/disable": "fixed", "POST /auth/users/:id/enable": "fixed",
  "GET /auth/access": "fixed", "GET /auth/roles": "fixed", "GET /auth/access-list": "fixed", "POST /auth/roles": "fixed", "PATCH /auth/roles/:id": "fixed", "DELETE /auth/roles/:id": "fixed", "POST /auth/bundles": "fixed", "PATCH /auth/bundles/:id": "fixed", "DELETE /auth/bundles/:id": "fixed",
  "GET /auth/bundles/:id/versions": "fixed", "POST /auth/bundles/:id/restore": "fixed", "PUT /auth/roles/:role/bundles": "fixed", "POST /auth/roles/:role/add-area": "fixed",
  "GET /speed/server": "fixed", "GET /system/health": "fixed", "GET /system/server-stats": "fixed",
  "GET /alerts/daily-summary": "fixed", "GET /alerts/low-stock-check": "fixed",
  // today
  "GET /owner/summary": v("owner"),
  // Build 3 Part C: the backup request (admin) and its status (admin and accountant), checked in routes/backups.ts
  "GET /backups/status": "fixed", "POST /backups/request": "fixed",
  // Build 3 Part D: Data export, the admin and the accountant (routes/dataExport.ts)
  "GET /data-export/sets": "fixed", "GET /data-export/:set": "fixed",
  "GET /dashboard/stats": v("dashboard"), "GET /dashboard/activity": v("dashboard"), "GET /dashboard/sales-by-day": v("dashboard"), "GET /dashboard/top-items": v("dashboard"),
  "GET /orders": v("pos", "order_log"), "GET /orders-staff": v("pos", "order_log"), "GET /orders/:id": v("pos", "order_log"), "GET /orders/:id/corrections": v("pos", "order_log"), "GET /orders/:id/vat-preview": v("pos", "order_log", "school"), "GET /orders-signal": v("pos", "order_log"), "GET /live-signal": v("pos", "order_log"),
  "POST /orders": a("pos"), "PATCH /orders/:id/customer": c("pos"), "PATCH /orders/:id/discount": c("pos"), "POST /orders/:id/discounts/:did/reverse": c("pos"), "GET /order-discount-settings": v("pos", "order_log"), "PATCH /orders/:id/notes": c("pos"), "PATCH /orders/:id/payment": c("pos"), "GET /orders/:id/payment-method": act("payment_method_change")("order_log"), "POST /orders/:id/payment-method": act("payment_method_change")("order_log"),
  "PATCH /orders/:id/status": c("pos"), "PATCH /orders/:id/table": c("pos"),
  "PATCH /orders/:id/cancel": "fixed", "POST /orders/:id/corrections": "fixed", "POST /orders/:id/kots/:kot/cancel": act("pos_cancel_kot")("pos"), "POST /orders/:id/print-log": "fixed", "POST /orders/:id/items/:itemId/remove": act("pos_remove_item")("pos"),
  "GET /order-corrections": "fixed", "GET /bill-print-logs": "fixed",
  "GET /table-requests": v("pos", "order_log"), "PATCH /table-requests/:id/resolve": c("pos"),
  "GET /tables": v("pos", "tables", "order_log"), "PATCH /tables/:id/occupy": c("pos"), "POST /tables": a("tables"), "DELETE /tables/:id": d("tables"), "PATCH /tables/:id/rename": c("tables"),
  "GET /cash/day": v("cash_drawer"), "GET /cash/history": v("cash_drawer"), "POST /cash/open": a("cash_drawer"), "POST /cash/close": act("drawer_close")("cash_drawer"), "POST /cash/movements": a("cash_drawer"), "POST /cash/payout": a("cash_drawer"),
  "POST /cash/movements/:id/void": "fixed", "POST /cash/reopen": "fixed", "POST /cash/opening": "fixed",
  // hotel
  "GET /stays": v("hotel_rooms", "pos"), "GET /stays/:id": v("hotel_rooms", "pos"), "GET /stays/rooms": v("hotel_rooms", "pos"),
  "GET /stays/:id/history": v("hotel_desk"), "GET /stays/guests": v("hotel_desk"),
  "POST /stays": a("hotel_desk"), "PATCH /stays/:id": c("hotel_desk"), "POST /stays/:id/close": c("hotel_desk"), "POST /stays/:id/cancel": c("hotel_desk"), "POST /stays/guests/:customerId/promote": c("hotel_desk"),
  "POST /stays/:id/bill": v("hotel_desk", "receivables"), "PATCH /stays-settings": c("hotel_setup"),
  "GET /hotel/setup": v("hotel_desk", "housekeeping", "hotel_money"), "GET /hotel/today": v("hotel_desk"), "GET /hotel/calendar": v("hotel_desk"), "GET /hotel/availability": v("hotel_desk"),
  "GET /hotel/reservations": v("hotel_desk"), "GET /hotel/reservations/:id": v("hotel_desk"),
  "POST /hotel/reservations": a("hotel_desk"), "PATCH /hotel/reservations/:id": c("hotel_desk"), "POST /hotel/reservations/:id/dates": c("hotel_desk"), "POST /hotel/reservations/:id/move": c("hotel_desk"),
  "POST /hotel/reservations/:id/check-in": c("hotel_desk"), "POST /hotel/reservations/:id/cancel": c("hotel_desk"), "POST /hotel/reservations/:id/no-show": c("hotel_desk"), "POST /hotel/reservations/:id/reinstate": c("hotel_desk"), "POST /hotel/reservations/:id/rate": c("hotel_desk"),
  "GET /hotel/housekeeping": v("housekeeping"), "POST /hotel/rooms/:tableId/status": "fixed",
  "POST /hotel/blocks": a("hotel_setup"), "POST /hotel/blocks/:id/release": c("hotel_setup"), "POST /hotel/room-types": a("hotel_setup"), "PATCH /hotel/room-types/:id": c("hotel_setup"),
  "PATCH /hotel/rooms/:tableId": c("hotel_setup"), "POST /hotel/seasons": a("hotel_setup"), "PATCH /hotel/seasons/:id": c("hotel_setup"), "POST /hotel/rates": a("hotel_setup"), "DELETE /hotel/rates/:id": d("hotel_setup"),
  "POST /hotel/channels": a("hotel_setup"), "PATCH /hotel/channels/:id": c("hotel_setup"), "POST /hotel/channel-room-map": a("hotel_setup"), "DELETE /hotel/channel-room-map/:id": d("hotel_setup"),
  "PATCH /hotel/settings": c("hotel_setup"), "POST /hotel/charge-items": a("hotel_setup"), "PATCH /hotel/charge-items/:id": c("hotel_setup"),
  "GET /hotel/fx": v("usd_rate"), "POST /hotel/fx": a("usd_rate"), "POST /hotel/fx/fetch": c("usd_rate"),
  "GET /hotel/reservations/:id/folio": v("hotel_money"), "GET /hotel/invoices/:id": v("hotel_money"), "GET /hotel/charge-items": v("hotel_money"),
  "POST /hotel/reservations/:id/folio-lines": a("hotel_money"), "POST /hotel/reservations/:id/payments": a("hotel_money"), "POST /hotel/reservations/:id/invoice": a("hotel_money"),
  "POST /hotel/invoices/:id/print": p("hotel_money"), "POST /hotel/credit-notes/:id/print": p("hotel_money"), "POST /hotel/payments/:id/print": p("hotel_money"), "POST /hotel/reservations/:id/statement": p("hotel_money"),
  "POST /hotel/reservations/:id/refund": c("hotel_refunds"), "POST /hotel/reservations/:id/forfeit": c("hotel_refunds"),
  // H4 calendar sync (owner, 2026-12-03): the admin's links and feeds; reception's imported bookings, conflicts and holds
  "GET /hotel/ical": v("hotel_desk", "hotel_setup"), "GET /hotel/ical/feeds/:id/events": v("hotel_desk", "hotel_setup"), "PATCH /hotel/ical/settings": c("hotel_setup"),
  "POST /hotel/ical/exports": a("hotel_setup"), "POST /hotel/ical/exports/:id/rotate": c("hotel_setup"), "POST /hotel/ical/exports/:id/revoke": c("hotel_setup"),
  "POST /hotel/ical/feeds": a("hotel_setup"), "PATCH /hotel/ical/feeds/:id": c("hotel_setup"), "POST /hotel/ical/feeds/:id/fetch": c("hotel_setup"),
  "POST /hotel/ical/conflicts/:id/resolve": c("hotel_desk"), "POST /hotel/ical/events/:id/ignore": c("hotel_desk"), "POST /hotel/ical/events/:id/booking": c("hotel_desk"),
  "POST /hotel/reservations/:id/complete": c("hotel_desk"), "POST /hotel/reservations/:id/platform-alert": c("hotel_desk"), "POST /hotel/reservations/:id/manual-close": c("hotel_desk"),
  // migration 039: room service and amenities (a charge item's folio line also needs hotel_money edit, checked in the route)
  "GET /hotel/reservations/:id/requests": v("hotel_desk"), "POST /hotel/reservations/:id/requests": a("hotel_desk"), "POST /hotel/requests/:id/deliver": c("hotel_desk"),
  "POST /hotel/requests/:id/cancel": c("hotel_desk"), "PATCH /hotel/reservations/:id/room-note": c("hotel_desk"), "GET /hotel/requests/open": v("hotel_desk"),
  // migration 040: the sheet import, admin only (requireAdmin in the routes)
  // Build 12 (owner, 2026-12-20): the import list and one import are reads, so they are views (the activity log logs actions only)
  "GET /hotel/import": v("hotel_setup"), "POST /hotel/import/dry-run": act("sheet_import")("hotel_setup"), "GET /hotel/import/:id": v("hotel_setup"), "PATCH /hotel/import/:id/rows/:row": act("sheet_import")("hotel_setup"),
  "PUT /hotel/import/mappings": act("sheet_import")("hotel_setup"), "POST /hotel/import/:id/confirm": act("sheet_import")("hotel_setup"),
  // migration 044 (owner, 2026-12-06): paying later, platform settlements and commissions; front desk views only
  "GET /hotel/platform-receivables": v("hotel_platform"), "GET /hotel/platform-settlements": v("hotel_platform"), "GET /hotel/commissions": v("hotel_platform"),
  "POST /hotel/platform-settlements": a("hotel_platform"), "POST /hotel/commissions/:id/pay": c("hotel_platform"),
  "POST /hotel/commissions": act("commission_manual")("hotel_platform"), // Build 11: was the admin's and the accountant's (migration 045)
  "POST /hotel/platform-settlements/:id/print": p("hotel_platform"), "POST /hotel/commissions/:id/print": p("hotel_platform"),
  "POST /hotel/platform-settlements/:id/void": "fixed", "POST /hotel/commissions/:id/void": "fixed",
  "GET /hotel/payment-states": v("hotel_desk", "hotel_money", "hotel_platform"),
  // H2b slice 2: Sulimha's books (Hotel > Accounts), and the front desk's device settlements and cash counts
  "GET /hotel/books/settings": v("hotel_books"), "GET /hotel/books/days": v("hotel_books"), "GET /hotel/books/days/:day": v("hotel_books"),
  "POST /hotel/books/days/:day/post": c("hotel_books"), "GET /hotel/books/trial-balance": v("hotel_books"), "GET /hotel/books/audit-trail": v("hotel_books"), "GET /hotel/books/profit-loss": v("hotel_books"), "GET /hotel/books/balance-sheet": v("hotel_books"),
  "GET /hotel/books/accounts": v("hotel_books"), "POST /hotel/books/accounts": a("hotel_books"), "PATCH /hotel/books/accounts/:code": c("hotel_books"), "DELETE /hotel/books/accounts/:code": d("hotel_books"),
  "POST /hotel/books/accounts/:code/requests": a("hotel_books"), "POST /hotel/books/requests/:id/decide": "fixed", "POST /hotel/books/chart/approve": "fixed", "POST /hotel/books/lhc-links/:id/journal": "fixed",
  "GET /hotel/books/opening": v("hotel_books"), "POST /hotel/books/opening/fill": c("hotel_books"), "POST /hotel/books/opening/lines": a("hotel_books"), "DELETE /hotel/books/opening/lines/:id": d("hotel_books"),
  "POST /hotel/books/opening/confirm": "fixed", "POST /hotel/books/opening/reopen": "fixed",
  "GET /hotel/device-settlements": v("hotel_money", "hotel_books"), "POST /hotel/device-settlements": a("hotel_money"), "POST /hotel/device-settlements/:id/void": "fixed", "POST /hotel/device-settlements/:id/print": p("hotel_money"),
  "GET /hotel/cash-counts": v("hotel_money", "hotel_books"), "POST /hotel/cash-counts": a("hotel_money"), "POST /hotel/cash-counts/:id/void": "fixed",
  // Build 17 part 3: Sulimha's paper invoices before the go-live date (adding is Add on its accounts; voiding is locked, fixed)
  "GET /hotel/books/journal-options": v("hotel_books"), "GET /hotel/books/journals": v("hotel_books"), "POST /hotel/books/journals": act("sulimha_journal")("hotel_books"), "POST /hotel/books/journals/:id/reverse": act("sulimha_journal")("hotel_books"),
  "GET /hotel/books/paper-summary": v("hotel_books"), "GET /hotel/books/paper-invoices": v("hotel_books"), "POST /hotel/books/paper-invoices": a("hotel_books"), "POST /hotel/books/paper-invoices/:id/void": "fixed", "GET /hotel/books/ird-upload/sales": act("export")("hotel_books"),
  // Build 17 parts 1, 2, 4 (migration 070): Sulimha's purchases, Purchase Register, VAT return; voids, filing and the checklist are locked
  "GET /hotel/books/purchases": v("hotel_books"), "POST /hotel/books/purchases": a("hotel_books"), "POST /hotel/books/purchases/:id/correct": act("sulimha_bill_correct")("hotel_books"), "POST /hotel/books/purchases/:id/void": "fixed",
  "GET /hotel/books/purchase-register": v("hotel_books"), "GET /hotel/books/ird-upload/purchases": act("export")("hotel_books"),
  "GET /hotel/books/vat-return": v("hotel_books"), "POST /hotel/books/vat-return/file": "fixed", "POST /hotel/books/vat-return/checklist": "fixed",
  // 080: the months and the filing register; voiding a filing and correcting its record are page actions
  "GET /hotel/books/vat-return/periods": v("hotel_books"), "POST /hotel/books/vat-return/filings/:id/void": act("vat_filing_void")("hotel_books"), "POST /hotel/books/vat-return/filings/:id/correct": act("vat_filing_correct")("hotel_books"),
  "POST /hotel/folio-lines/:id/reverse": "fixed", "POST /hotel/invoices/:id/credit-notes": "fixed", "POST /hotel/payments/:id/void": "fixed", "POST /hotel/reservations/:id/owed-by": "fixed", "GET /hotel/charge-items-plus-vat": "fixed",
  // counter sales (migration 051): seen with the hotel's money; recorded by reception and the admin only (the handler decides)
  "GET /hotel/counter-sales": v("hotel_money"), "GET /hotel/counter-sales/:id": v("hotel_money"), "POST /hotel/counter-sales": act("counter_sale")("hotel_money"), "POST /hotel/charge-items-plus-vat": act("charge_vat_mark")("hotel_setup"),
  // stock and menu
  "GET /menu-items": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-items/:id": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-items/:id/recipes": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-categories": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-changelog": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-gaps/no-ingredients": v("pos", "menu", ...STOCK_VIEW, "order_log"),
  "PATCH /menu-items/:id": "fixed",
  "POST /menu-items": a("menu"), "DELETE /menu-items/:id": d("menu"), "POST /menu-items/:id/recipes": a("menu"), "PATCH /menu-items/:id/recipes/:ingredientId": c("menu"), "DELETE /menu-items/:id/recipes/:ingredientId": d("menu"),
  "POST /menu-categories": a("menu"), "PATCH /menu-categories/:id": c("menu"), "DELETE /menu-categories/:id": d("menu"),
  "GET /menu-items/:id/costing": act("see_costs")("menu"), "POST /menu-items/:id/retire": act("menu_retire")("menu"), "POST /menu-items/:id/restore": act("menu_retire")("menu"),
  "GET /inventory": v(...STOCK_VIEW, "owner", "suppliers", "purchases"), "GET /inventory/components": v(...STOCK_VIEW), "GET /inventory/pack-suggestions": v(...STOCK_VIEW), "GET /inventory/export-data": v(...STOCK_VIEW), "GET /inventory/logs": v(...STOCK_VIEW), "GET /inventory/requests": v(...STOCK_VIEW, "dashboard"),
  // migration 042: the Stock Log by date, the summary, counts (anyone with Inventory edit counts; the admin decides and sets tolerances)
  "GET /inventory/stock-log": v(...STOCK_VIEW), "GET /inventory/stock-log/export": v(...STOCK_VIEW), "GET /inventory/summary": v(...STOCK_VIEW), "GET /inventory/counts": v(...STOCK_VIEW, "dashboard"),
  "GET /inventory/count-status": v(...STOCK_VIEW, "dashboard"), "POST /inventory/:id/count": a(...STOCK_VIEW),
  // Build 11: approving counts and stock requests and setting a count's tolerance are the stock pages' Approve (only the admin by default)
  "POST /inventory/counts/:id/approve": act("approve")(...STOCK_VIEW), "POST /inventory/counts/:id/reject": act("approve")(...STOCK_VIEW),
  "POST /inventory/counts/:id/review": act("approve")(...STOCK_VIEW), "PATCH /inventory/:id/count-settings": act("approve")(...STOCK_VIEW),
  "GET /inventory/unlinked": v(...STOCK_VIEW), "GET /inventory/usage-map": v(...STOCK_VIEW), "GET /inventory/usage-report": v(...STOCK_VIEW),
  "POST /inventory": a(...ING), "PATCH /inventory/:id": c(...ING), "POST /inventory/:id/adjust": c(...ING), "POST /inventory/requests/:id/cancel": c(...STOCK_VIEW), "PUT /inventory/:id/components": c(...ING), "PATCH /inventory/:id/made-in-house": c(...ING), "PATCH /inventory/:id/source": c(...ING),
  "DELETE /inventory/:id": d(...ING), "POST /inventory/:id/hide": d(...ING), "POST /inventory/:id/show": d(...ING), "POST /inventory/requests/:id/approve": act("approve")(...STOCK_VIEW), "POST /inventory/requests/:id/reject": act("approve")(...STOCK_VIEW), "POST /inventory/:id/purchase": a("purchases"),
  "GET /waste": v(...STOCK_VIEW), "GET /waste/monthly-report": v(...STOCK_VIEW), "POST /waste": a(...ING), "DELETE /waste/:id": d(...ING),
  "GET /equipment": v(...STOCK_VIEW), "GET /equipment/logs": v(...STOCK_VIEW), "POST /equipment": a(...ING), "PATCH /equipment/:id": c(...ING), "POST /equipment/:id/log": a(...ING), "DELETE /equipment/:id": d(...ING),
  "GET /suppliers": v("suppliers", ...STOCK_VIEW, "owner", "purchases", "accounts"), "GET /ingredient-suppliers": v("suppliers"), "GET /ingredient-suppliers/unmapped": v("suppliers", ...STOCK_VIEW),
  "POST /suppliers": a("suppliers"), "PATCH /suppliers/:id": c("suppliers"), "POST /ingredient-suppliers": a("suppliers"), "DELETE /ingredient-suppliers/:id": d("suppliers"),
  "GET /suppliers/:id/ledger": v("purchases"), "GET /price-history": v("purchases"), "GET /payables/aging": v("purchases"), "GET /payables/settings": v("purchases"), "PATCH /payables/settings": c("purchases"),
  "GET /purchase-bills": v("purchases"), "GET /purchase-bills/:id": v("purchases"), "GET /purchase-bills/:id/returnable": v("purchases"), "GET /purchase-bills/check": v("purchases", ...STOCK_VIEW), "POST /purchase-bills": a("purchases"), "POST /purchase-bills/:id/correct": act("bill_correct")("purchases"), "POST /purchase-bills/:id/additions": a("purchases"),
  "GET /purchase-bills/recorded-only": "fixed", // Build 19: the admin's list of old bills recorded without stock
  "POST /purchase-bills/:id/void": "fixed",
  // Build 13 A2: purchases without a bill (cash vouchers), the monthly list and its download, the accountant's review, the admin's limits
  "POST /cash-vouchers": act("cash_voucher_add")("purchases"), "GET /cash-vouchers": v("purchases"), "GET /cash-vouchers/export": v("purchases"),
  "POST /cash-vouchers/:id/review": act("cash_voucher_review")("purchases"), "PATCH /cash-vouchers/settings": "fixed", "GET /accounting-choices": "fixed", "PUT /accounting-choices": "fixed",
  // Build 13 A1: the count cycle (what is done and what is due), and its settings (the stock page's Approve, like the count settings)
  "GET /inventory/count-cycle": v(...STOCK_VIEW), "PATCH /inventory/count-cycle": act("approve")(...STOCK_VIEW),
  // migration 043: the head chef / head barista send a bill for approval; the admin, accountant or a supervisor decide (role rules in the routes)
  "POST /purchase-bills/requests": "fixed", "GET /purchase-bills/requests": "fixed", "POST /purchase-bills/requests/:id/approve": "fixed",
  "POST /purchase-bills/requests/:id/reject": "fixed", "PATCH /purchase-bills/requests/:id": "fixed", "POST /purchase-bills/requests/:id/cancel": "fixed",
  "GET /supplier-payments": v("purchases"), "GET /supplier-payments/:id": v("purchases"), "POST /supplier-payments": a("purchases"), "POST /supplier-payments/:id/allocate": c("purchases"), "POST /supplier-payments/:id/void": "fixed",
  "GET /debit-notes": v("purchases"), "GET /debit-notes/:id": v("purchases"), "POST /debit-notes": a("purchases"), "POST /debit-notes/:id/allocate": c("purchases"), "POST /debit-notes/:id/void": "fixed",
  // people and school
  "GET /loyalty/customers": v("loyalty", "pos", "order_log", "receivables"), "POST /loyalty/customers": a("loyalty", "pos"), "PATCH /loyalty/customers/:id": c("loyalty", "pos"), "GET /loyalty/customers/:id/orders": v("loyalty", "pos", "order_log", "receivables"),
  "GET /loyalty/customers/:id/point-logs": v("loyalty", "pos", "order_log", "receivables"), "GET /loyalty/point-logs": v("loyalty", "pos", "order_log", "receivables"), "GET /loyalty/redemption-logs": v("loyalty", "pos", "order_log", "receivables"),
  "POST /loyalty/customers/:id/archive": c("customer_records"), "POST /loyalty/customers/:id/unarchive": c("customer_records"), "POST /loyalty/customers/:id/promote": c("customer_records"), "DELETE /loyalty/customers/:id": d("customer_records"),
  "POST /loyalty/customers/:id/points": act("loyalty_points")("loyalty"),
  // migration 041: the reward levels; seen with Loyalty or POS (redeeming at the till), edited by the admin only
  "GET /loyalty/rewards": v("loyalty", "pos"), "POST /loyalty/rewards": act("loyalty_rewards")("loyalty"), "PATCH /loyalty/rewards/:id": act("loyalty_rewards")("loyalty"),
  // Events rewards (migration 052): verify and give with the Events area; the admin edits the rewards and the rules and voids
  "GET /events/rewards": v("events"), "POST /events/rewards": act("events_setup")("events"), "PATCH /events/rewards/:id": act("events_setup")("events"), "PUT /events/rules": act("events_setup")("events"), "PUT /events/steps": act("events_setup")("events"),
  "GET /events/guests": v("events"), "POST /events/proofs": a("events"), "POST /events/claims/check": v("events"), "POST /events/claims": a("events"), "GET /events/claims": v("events"),
  "GET /events/claims/:id/proof": v("events"), "POST /events/claims/:id/give": c("events"), "POST /events/claims/:id/void": "fixed",
  "GET /school/courses": v("school"), "GET /school/batches": v("school"), "GET /school/enrolments": v("school"), "GET /school/enrolments/:id": v("school"), "GET /school/credit-notes": v("school"), "GET /school/refunds": v("school"),
  "POST /school/enrolments": a("school"),
  "POST /school/courses": a("school_setup"), "PATCH /school/courses/:id": c("school_setup"), "POST /school/batches": a("school_setup"), "PATCH /school/batches/:id": c("school_setup"), "POST /school/enrolments/:id/complete": c("school_setup"),
  "GET /school/enrolments/:id/withdrawal": "fixed", "GET /school/refundable": "fixed", "POST /school/enrolments/:id/cancel": "fixed", "POST /school/enrolments/:id/withdraw": "fixed", "POST /school/refunds": "fixed",
  "POST /school/credit-notes/:id/void": "fixed", "POST /school/enrolments/:id/adjust": "fixed", "POST /school/fee-invoices/:id/void": "fixed", "POST /school/refunds/:id/void": "fixed",
  "GET /reports/fees-due": v("school_reports"), "GET /reports/fees-collected": v("school_reports"), "GET /reports/batch-fees": v("school_reports"), "GET /reports/advance-course-fees": v("school_reports"),
  "GET /staff/comments": v("staff"), "POST /staff/comments": a("staff"), "DELETE /staff/comments/:id": d("staff"), "GET /staff/punches": v("staff"), "POST /staff/punch": a("staff"), "GET /staff/shifts": v("staff"),
  "GET /staff/members": v("shifts"), "PUT /staff/shifts/:userId": act("staff_shifts")("shifts"),
  "GET /accounts": "fixed", "PATCH /accounts/:id": "fixed", "GET /accounts/customers": "fixed",
  "GET /accounts/conversion-preview": "fixed", "GET /accounts/conversions": "fixed", "GET /accounts/conversion/customers/:id/preview": "fixed", "POST /accounts/conversion/customers/:id/convert": "fixed",
  // money
  "GET /expenses": v("expenses"), "GET /expenses/summary": v("expenses"), "GET /expenses/:id/attachments": v("expenses"), "GET /expenses/:id/history": v("expenses"), "GET /expenses/attachments/:aid/file": v("expenses"),
  "POST /expenses": a("expenses"), "PATCH /expenses/:id": c("expenses"), "POST /expenses/:id/attachments": a("expenses"), "DELETE /expenses/attachments/:aid": d("expenses"), "POST /expenses/copy-recurring": a("expenses"),
  "POST /expenses/:id/void": "fixed",
  "GET /ledger/collections": v("ledgers"), "GET /ledger/mode": v("ledgers"),
  "GET /receivables/customers": v("receivables"), "GET /receivables/customers/:id": v("receivables"), "GET /receivables/invoices/:orderId": v("receivables"), "GET /receivables/open-invoices": v("receivables"),
  "GET /receivables/overdue": v("receivables"), "GET /receivables/settings": v("receivables"), "GET /receivables/customers/:id/summary": v("receivables", "pos"),
  "GET /receipts": v("receivables"), "GET /receipts/:id": v("receivables"), "POST /receipts": a("receivables"), "POST /receipts/:id/allocate": c("receivables"), "GET /credit-notes": v("receivables"),
  "POST /receipts/:id/void": "fixed", "POST /credit-notes": "fixed", "POST /credit-notes/:id/void": "fixed", "POST /receivables/invoices/:orderId/cancel": "fixed", "POST /receivables/invoices/:orderId/move": "fixed",
  "PATCH /receivables/customers/:id/pan": c("credit_control"), "PATCH /receivables/customers/:id/terms": c("credit_control"), "PATCH /receivables/receipts/:id/tds-reference": c("credit_control"), "PATCH /receivables/settings": c("credit_control"),
  "GET /settlements": v("settlements"), "GET /settlements/preview": v("settlements"), "POST /settlements": a("settlements"), "PATCH /settlements/settings": c("settlements"), "POST /settlements/:id/void": "fixed",
  "GET /tax-payments": v("taxes"), "GET /tax-payments/suggest": v("taxes"), "GET /tax-payments/vat-suggest": v("taxes"), "POST /tax-payments": a("taxes"), "POST /tax-payments/:id/void": "fixed",
  "POST /opening-bills": a("accounts"),
  "GET /costing/break-even": act("see_costs")("expenses"), "GET /costing/config": act("see_costs")("expenses"), "GET /costing/menu-summary": act("see_costs")("expenses"), "GET /costing/month-summary": act("see_costs")("expenses"), "GET /costing/pnl": act("see_costs")("expenses"), "GET /costing/pnl-year": act("see_costs")("expenses"),
  "GET /costing/rates": act("see_costs")("expenses"), "POST /costing/profiles": act("costing_setup")("expenses"), "PATCH /costing/profiles/:id": act("costing_setup")("expenses"), "DELETE /costing/profiles/:id": act("costing_setup")("expenses"), "POST /costing/resources": act("costing_setup")("expenses"), "PATCH /costing/resources/:id": act("costing_setup")("expenses"),
  "DELETE /costing/resources/:id": act("costing_setup")("expenses"), "POST /costing/seed-defaults": act("costing_setup")("expenses"), "PUT /costing/assign-profile": act("costing_setup")("expenses"), "PUT /costing/settings": act("costing_setup")("expenses"),
  "GET /profit/daily": act("profit_daily")("order_log"), "POST /profit/recalculate": act("profit_recalc")("order_log"), "GET /profit/net-daily": act("see_costs")("expenses"),
  "GET /payroll/advances": v("payroll"), "GET /payroll/employees": v("payroll"), "GET /payroll/employees/:id": v("payroll"), "GET /payroll/payments": v("payroll"), "GET /payroll/register": v("payroll"),
  "GET /payroll/reports/salary-tds": v("payroll"), "GET /payroll/reports/ssf": v("payroll"), "GET /payroll/rules": v("payroll"), "GET /payroll/runs": v("payroll"), "PATCH /payroll/payslips/:id": c("payroll"),
  "PATCH /payroll/rules/:code": c("payroll"), "POST /payroll/advances": a("payroll"), "POST /payroll/payments": a("payroll"), "POST /payroll/rules/:code/confirm": c("payroll"), "POST /payroll/runs": a("payroll"),
  "POST /payroll/runs/:id/refresh": c("payroll"), "POST /payroll/slabs": a("payroll"), "POST /payroll/slabs/:id/confirm": c("payroll"), "PATCH /payroll/employees/:id": act("payroll_staff")("payroll"), "POST /payroll/advances/:id/void": "fixed",
  "POST /payroll/employees": act("payroll_staff")("payroll"), "POST /payroll/employees/:id/structures": act("payroll_staff")("payroll"), "PATCH /payroll/structures/:id": act("payroll_staff")("payroll"), "POST /payroll/no-payroll": act("payroll_approve")("payroll"), "POST /payroll/payments/:id/void": "fixed",
  "POST /payroll/runs/:id/approve": act("payroll_approve")("payroll"), "POST /payroll/runs/:id/reopen": act("payroll_approve")("payroll"),
};
// the gl and reports routes: all the accountant's area, except the fixed ones below (listed by pattern to keep the map short)
const GL_FIXED = new Set(["POST /gl/opening/reopen", "PATCH /gl/report-settings", "POST /gl/days/:day/reopen", "POST /gl/months/:y/:m/reopen", "POST /gl/months/:y/:m/close", "POST /gl/opening/confirm", "PATCH /gl/settings"]);
// the gl writes and their actions (a new one must be added here, or the route-list test fails)
const GL_WRITE: Record<string, string> = {
  "POST /gl/accounts": "add", "POST /gl/journals": "add", "POST /gl/opening/lines": "add", "POST /gl/tax-rates": "add", "POST /gl/tds-types": "add",
  "PATCH /gl/accounts/:code": "change", "PATCH /gl/expense-map": "change", "PATCH /gl/menu-categories/:id": "change", "PATCH /gl/opening/lines/:id": "change",
  "PATCH /gl/tax-rates/:id": "change", "PATCH /gl/tds-types/:id": "change", "POST /gl/days/:day/post": "change", "POST /gl/journals/:id/reverse": "gl_reverse",
  "POST /gl/opening/fill": "change", "POST /gl/settings/tds-receivable-rate/confirm": "change", "POST /gl/tax-rates/:id/confirm": "change", "POST /gl/tds-types/:id/confirm": "change",
  "DELETE /gl/opening/lines/:id": "delete",
};
const HOTEL_REPORTS = new Set(["GET /reports/hotel-sales-register", "GET /reports/hotel-master-bill", "GET /reports/hotel-corrections", "GET /reports/hotel-payments", "GET /reports/hotel-deposits", "GET /reports/hotel-receivables", "GET /reports/hotel-commissions"]);

// The rule of a route (key = "METHOD " + the Express route path). Unknown routes answer undefined.
export function specOf(key: string): Spec | undefined {
  if (ROUTE_ACCESS[key]) return ROUTE_ACCESS[key];
  const [method, path] = key.split(" ");
  if (path === "/gl/vat-status") return v("pos", "order_log", "accounts");
  // reference lists other pages' screens need to show (least privilege: the list, not the whole Chart of Accounts)
  if (key === "GET /gl/tds-types") return v("accounts", "expenses", "suppliers", "purchases");
  if (key === "GET /gl/months") return v("accounts", "reports", "taxes");
  if (key === "GET /gl/accounts") return v("accounts", "reports");
  if (path.startsWith("/gl/")) return GL_FIXED.has(key) ? "fixed" : method === "GET" ? v("accounts") : GL_WRITE[key] ? act(GL_WRITE[key])("accounts") : undefined;
  if (HOTEL_REPORTS.has(key)) return v("sulimha_registers");
  if (path === "/reports/export/:report") return "fixed"; // each export checks its own report's area (exportArea)
  if (path.startsWith("/reports/")) return v("reports");
  return undefined;
}

// Each export's area (the export route serves every report)
export function exportArea(report: string): string {
  if (report.startsWith("hotel-")) return "sulimha_registers";
  if (report.startsWith("sulimha-")) return "hotel_books"; // H2b: Hotel > Accounts (Sulimha's own books)
  if (["fees-due", "fees-collected", "batch-fees", "advance-course-fees"].includes(report)) return "school_reports";
  return "reports";
}

// ── bundles (owner, 2026-12-02; research: docs/research/access-bundles.md) ──
// A role's access = the highest level any of its bundles gives each area (no "deny": the fixed rules stay in code, like
// an AWS permissions boundary). Built-in bundles "std:<role>" take their areas from the defaults above and follow the
// code; the admin's own bundles are rows in access_bundle_areas. A role with no bundle at all (only before migration 036
// ran) keeps the defaults with its old role_area_access adjustments.
export type Levels = Record<string, Level>; // area -> view | edit (access_bundle_areas)
export type Actions = Record<string, string[]>; // area -> the actions beyond the level (access_bundle_actions)
// view and edit as before (edit = add and change); acts = every action held, in the screen order
export type Effective = Record<string, { view: boolean; edit: boolean; acts: string[] }>;
export const BUNDLES_PER_ROLE = 10;

// The actions an area has, in the screen order. Add and Change only where a route of the area adds or changes (a page that
// only adds records has no Change box); Edit is every one of them the area has.
let used: Set<string> | null = null;
const routeUses = (area: string, action: string) => {
  used ??= new Set(Object.entries({ ...ROUTE_ACCESS, ...Object.fromEntries(Object.entries(GL_WRITE).map(([k, x]) => [k, act(x)("accounts")])) })
    .flatMap(([, s]) => (typeof s === "object" ? s.areas.map(ar => `${ar}.${s.action}`) : [])));
  return used.has(`${area}.${action}`);
};
export function everydayOf(a: AreaDef): string[] {
  if (!a.levels.includes("edit")) return [];
  const x = ["add", "change"].filter(k => routeUses(a.key, k));
  return x.length ? x : ["add", "change"];
}
export function actionsOf(a: AreaDef): string[] {
  const has = new Set(["view", ...everydayOf(a), ...(a.same ?? []), ...Object.keys(a.acts ?? {})]);
  return [...ACTION_ORDER.filter(x => has.has(x)), ...[...has].filter(x => !ACTION_ORDER.includes(x))];
}
export function builtinAreas(key: string): Levels {
  const role = key.slice(4);
  const out: Levels = {};
  for (const a of AREAS) { const d = defaultOf(role, a); if (d.edit) out[a.key] = "edit"; else if (d.view) out[a.key] = "view"; }
  return out;
}
// The page actions a role holds by default (before Build 11 a list of role names in the code, outside the grid)
export const roleActs = (role: string, a: AreaDef) => Object.entries(a.acts ?? {}).filter(([, roles]) => roles.includes(role)).map(([k]) => k);
// A built-in bundle's actions beyond its level: the "same" actions with Edit, and the roles listed for each other action
export function builtinActions(key: string): Actions {
  const role = key.slice(4);
  const out: Actions = {};
  for (const a of AREAS) {
    const x = [...(defaultOf(role, a).edit ? a.same ?? [] : []), ...roleActs(role, a)];
    if (x.length) out[a.key] = x;
  }
  return out;
}
// Actions added to a page after a bundle was saved (Addendum 1): "Everything on this page" stores the actions one by one, so a
// later action is not given; the screen shows it as new for a bundle that had every older one. since = the date the action
// came to the page (YYYY-MM-DD); without it the action is as old as the page.
export function newSince(a: AreaDef, held: string[], savedAt: Date): string[] {
  const day = savedAt.toISOString().slice(0, 10);
  const fresh = actionsOf(a).filter(x => (a.since?.[x] ?? "") > day);
  if (!fresh.length) return [];
  const older = actionsOf(a).filter(x => !fresh.includes(x));
  return older.every(x => held.includes(x)) ? fresh.filter(x => !held.includes(x)) : [];
}
// A bundle saved before Build 11 (an old version, the old grid rows): Edit included the "same" actions (migration 062 too)
export function legacyActions(l: Record<string, string>): Actions {
  const out: Actions = {};
  for (const [k, lv] of Object.entries(l)) { const s = AREA.get(k)?.same; if (lv === "edit" && s?.length) out[k] = [...s]; }
  return out;
}
export const levelsHash = (l: Levels, x: Actions = {}) =>
  [...Object.keys(l).sort().map(k => `${k}:${l[k]}`), ...Object.keys(x).sort().filter(k => x[k].length).map(k => `${k}+${[...x[k]].sort().join("+")}`)].join(",");
export function defaultOf(role: string, area: AreaDef) {
  const edit = area.levels.includes("edit") && area.edit.includes(role);
  return { view: edit || (area.levels.includes("view") && area.view.includes(role)), edit };
}
// One area's actions from a level and the extra actions (an action needs View, so View comes with any action)
function grantOf(a: AreaDef, level: string | undefined, extra: string[] | undefined): string[] {
  const own = actionsOf(a), out: string[] = [];
  if (level === "edit" && a.levels.includes("edit")) out.push("view", ...everydayOf(a));
  else if (level === "edit" || level === "view") out.push("view");
  for (const x of extra ?? []) if (own.includes(x)) out.push(x);
  if (out.length) out.push("view");
  return out;
}
export function effectiveOf(bundles: Levels[], actions: Actions[] = []): Effective {
  const out: Effective = {};
  for (const a of AREAS) {
    const held = new Set(bundles.flatMap((b, i) => grantOf(a, b[a.key], actions[i]?.[a.key])));
    const every = everydayOf(a);
    out[a.key] = { view: held.has("view"), edit: every.length > 0 && every.every(x => held.has(x)), acts: actionsOf(a).filter(x => held.has(x)) };
  }
  return out;
}

// Build 10: the areas before the stock split (migration 061 renames the rows; until it runs, and in old bundle versions, an
// old key gives the same level on both departments, so a custom bundle gives exactly the access it gave before)
// Before the split the head chef worked on kitchen stock only and the head barista on drinks only, whatever the bundle said:
// for them an old inventory_items gives their own department only (the same rule as migration 061).
export const SPLIT: Record<string, string[]> = { inventory: ["stock_kitchen", "stock_drinks"], inventory_items: ["ingredients_kitchen", "ingredients_drinks"] };
const OWN_DEPT: Record<string, string> = { head_chef: "ingredients_kitchen", head_barista: "ingredients_drinks" };
const splitKey = (k: string, role?: string) => (k === "inventory_items" && role && OWN_DEPT[role] ? [OWN_DEPT[role]] : SPLIT[k] ?? [k]);
export function splitLevels(l: Record<string, string>, role?: string): Levels {
  const out: Levels = {};
  for (const [k, lv] of Object.entries(l)) for (const key of splitKey(k, role)) if (out[key] !== "edit") out[key] = lv as Level;
  return out;
}
function legacyMap(rows: any[]) {
  const m = new Map<string, { view: boolean; edit: boolean }>();
  for (const r of rows) if (SPLIT[r.area]) for (const area of splitKey(r.area, r.role)) m.set(`${r.role}:${area}`, { view: r.canView, edit: r.canEdit });
  for (const r of rows) if (!SPLIT[r.area]) m.set(`${r.role}:${r.area}`, { view: r.canView, edit: r.canEdit }); // a new row wins over an old one
  return m;
}

type BundleState = { id: number; builtinKey: string | null; name: string; areas: Levels; actions: Actions; raw?: Levels };
export type CustomRole = { id: number; key: string; name: string; description: string | null; active: boolean; basedOn: string | null };
type State = { bundles: Map<number, BundleState>; roles: Map<string, number[]>; legacy: Map<string, { view: boolean; edit: boolean }>; custom: Map<string, CustomRole> };
let cache: { at: number; state: State } | null = null;
const TTL = 10_000;
export function clearAccessCache() { cache = null; }
let converted = false;
export const __resetConversionForTests = () => { converted = false; };

export async function loadState(ex: any = db): Promise<State> {
  if (ex === db && cache && Date.now() - cache.at < TTL) return cache.state;
  if (!converted && ex === db) { converted = true; await convertAdjustedRoles().catch(() => { converted = false; }); }
  // Build 14: the custom roles (migration 066); before the migration the table is missing and there are none
  const customRows = ex === db ? ex.select().from(rolesTable).catch(() => []) : ex.select().from(rolesTable);
  const [bs, areas, acts, rb, legacy, cr] = await Promise.all([ex.select().from(accessBundlesTable), ex.select().from(accessBundleAreasTable), ex.select().from(accessBundleActionsTable), ex.select().from(roleBundlesTable), ex.select().from(roleAreaAccessTable), customRows]);
  const bundles: State["bundles"] = new Map(bs.map((b: any) => [b.id, { id: b.id, builtinKey: b.builtinKey, name: b.name, areas: b.builtinKey ? builtinAreas(b.builtinKey) : {}, actions: b.builtinKey ? builtinActions(b.builtinKey) : {} }]));
  for (const r of areas) { const b = bundles.get(r.bundleId); if (b && !b.builtinKey) b.areas[r.area] = r.level as Level; }
  for (const r of acts) { const b = bundles.get(r.bundleId); if (b && !b.builtinKey) (b.actions[r.area] ??= []).push(r.action); }
  for (const b of bundles.values()) if (!b.builtinKey) { b.raw = b.areas; b.areas = splitLevels(b.areas); }
  const roles = new Map<string, number[]>();
  for (const r of rb) roles.set(r.role, [...(roles.get(r.role) ?? []), r.bundleId]);
  const custom = new Map<string, CustomRole>((cr as any[]).map(r => [customRoleKey(r.id), { id: r.id, key: customRoleKey(r.id), name: r.name, description: r.description, active: r.active, basedOn: r.basedOn }]));
  const state = { bundles, roles, legacy: legacyMap(legacy), custom };
  if (ex === db) cache = { at: Date.now(), state };
  return state;
}
export function adminAccess(): Effective {
  return Object.fromEntries(AREAS.map(a => [a.key, { view: true, edit: a.levels.includes("edit"), acts: actionsOf(a) }]));
}
export function effectiveFrom(state: State, role: string, override?: number[]): Effective {
  if (role === "admin") return adminAccess();
  // Build 14: a custom role has exactly what its bundles give (no defaults, no old grid rows); switched off or gone: nothing
  if (isCustomRole(role)) {
    if (!state.custom.get(role)?.active) return effectiveOf([]);
    const [l, x] = fromBundles(state, override ?? state.roles.get(role) ?? [], role);
    return effectiveOf(l, x);
  }
  const ids = override ?? state.roles.get(role);
  if (!ids) { // no bundle (only before migration 036): the defaults with the old grid's rows
    const l: Levels = {}, x: Actions = {}, std = builtinActions(`std:${role}`);
    for (const a of AREAS) {
      const row = state.legacy.get(`${role}:${a.key}`);
      const d = row ?? defaultOf(role, a);
      if (d.edit) l[a.key] = "edit"; else if (d.view) l[a.key] = "view";
      // the old grid's row: Edit with its same actions, and the role's own actions wherever it sees the page (as before)
      const extra = row ? [...(row.edit ? a.same ?? [] : []), ...(row.view || row.edit ? roleActs(role, a) : [])] : std[a.key];
      if (extra?.length) x[a.key] = extra;
    }
    return effectiveOf([l], [x]);
  }
  const [l, x] = fromBundles(state, ids, role);
  return effectiveOf(l, x);
}
function fromBundles(state: State, ids: number[], role: string): [Levels[], Actions[]] {
  const bs = ids.map(id => state.bundles.get(id));
  return [bs.map(b => (b?.raw ? splitLevels(b.raw, role) : b?.areas ?? {})), bs.map(b => b?.actions ?? {})];
}

// Once, on start-up after migration 036: a role the admin had adjusted in the old grid gets "<Role> (custom)" holding
// exactly its access then, so nothing changes for it (Build 11: with the actions its Edit included)
async function convertAdjustedRoles() {
  const [rows, assigned] = await Promise.all([db.select().from(roleAreaAccessTable), db.select().from(roleBundlesTable)]);
  const adjusted = [...new Set(rows.map(r => r.role))].filter(r => !assigned.some(a => a.role === r));
  if (!adjusted.length) return;
  const bundlesExist = (await db.select({ id: accessBundlesTable.id }).from(accessBundlesTable).limit(1)).length > 0;
  if (!bundlesExist) return; // migration 036 not run yet
  const legacy = legacyMap(rows);
  for (const role of adjusted) {
    const areas: Levels = {};
    for (const a of AREAS) { const x = legacy.get(`${role}:${a.key}`) ?? defaultOf(role, a); if (x.edit) areas[a.key] = "edit"; else if (x.view) areas[a.key] = "view"; }
    const actions = legacyActions(areas);
    for (const a of AREAS) { const own = areas[a.key] ? roleActs(role, a) : []; if (own.length) actions[a.key] = [...(actions[a.key] ?? []), ...own]; }
    const name = `${ROLE_NAME[role] ?? role} (custom)`;
    await db.transaction(async (tx) => {
      const [b] = await tx.insert(accessBundlesTable).values({ name, description: "Made from the access the admin had set for this role in Page access.", basedOn: `std:${role}`, basedOnHash: levelsHash(builtinAreas(`std:${role}`), builtinActions(`std:${role}`)), createdBy: "bundles start-up" }).onConflictDoNothing().returning();
      if (!b) return;
      const rowsIn = Object.entries(areas).map(([area, level]) => ({ bundleId: b.id, area, level }));
      if (rowsIn.length) await tx.insert(accessBundleAreasTable).values(rowsIn);
      const actsIn = Object.entries(actions).flatMap(([area, xs]) => xs.map(action => ({ bundleId: b.id, area, action })));
      if (actsIn.length) await tx.insert(accessBundleActionsTable).values(actsIn);
      await tx.insert(accessBundleVersionsTable).values({ bundleId: b.id, version: 1, name, description: b.description, areas, actions, savedBy: "bundles start-up" });
      await tx.insert(roleBundlesTable).values({ role, bundleId: b.id, assignedBy: "bundles start-up" });
    });
  }
}
export const ROLE_NAME: Record<string, string> = { accountant: "Accountant", supervisor: "Supervisor", staff: "Staff", head_chef: "Head chef", head_barista: "Head barista", reception: "Reception", housekeeping: "Housekeeping" };

// ── Build 14: roles with the café's own names (migration 066) ──
// A custom role is stored "custom:<id>" (users.role, role_bundles.role). It is never the admin, never on the locked list,
// never the IRD login and never confined like reception and housekeeping: it has only what its bundles give.
export const customRoleKey = (id: number) => `custom:${id}`;
export const isCustomRole = (role: unknown): boolean => typeof role === "string" && /^custom:\d+$/.test(role);
export const customRoleId = (role: string) => Number(role.slice("custom:".length));
// the built-in names a custom role may not take (compared in lower case, single spaces; the keys too: "head_chef")
export const BUILTIN_ROLE_NAMES: Record<string, string> = { admin: "Admin", ...ROLE_NAME, ird: "IRD officer", disabled: "Disabled" };
export const roleNameKey = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
const BUILTIN_KEYS = new Set(Object.entries(BUILTIN_ROLE_NAMES).flatMap(([k, n]) => [roleNameKey(k.replace(/_/g, " ")), roleNameKey(n), k, "administrator"]));
export const isBuiltinRoleName = (s: string) => BUILTIN_KEYS.has(roleNameKey(s));
// every role the grid and the impact preview work on: the built-in ones, then the custom ones by name
export const gridRolesOf = (state: State): string[] => [...GRID_ROLES, ...[...state.custom.values()].sort((a, b) => a.name.localeCompare(b.name)).map(r => r.key)];
// a role's name in words: "Head chef", "Night cashier"
export const roleLabelIn = (state: State, role: string) => BUILTIN_ROLE_NAMES[role] ?? state.custom.get(role)?.name ?? role.replace(/_/g, " ");
export async function roleLabel(role: string) { return BUILTIN_ROLE_NAMES[role] ?? (isCustomRole(role) ? roleLabelIn(await loadState(), role) : role.replace(/_/g, " ")); }
// null: may sign in; otherwise the message (a custom role that was switched off or deleted)
export async function customRoleRefusal(role: string): Promise<string | null> {
  if (!isCustomRole(role)) return null;
  const r = (await loadState()).custom.get(role);
  if (!r) return "Your role was deleted. Ask the admin to give your login another role.";
  return r.active ? null : `Your role "${r.name}" is switched off, so this login cannot be used now. Ask the admin.`;
}

// What a role may do in each area (the admin: everything)
export async function accessOf(role: string): Promise<Effective> {
  return role === "admin" ? adminAccess() : effectiveFrom(await loadState(), role);
}
// The one check (Build 11): may this role do this action on this area? "edit" = add and change (the old level).
export const holds = (x: Effective[string] | undefined, action: string) => !!x && (action === "edit" ? x.edit : x.acts.includes(action));
export async function can(role: string, area: string, action: string): Promise<boolean> {
  if (role === "admin") return true;
  return holds((await accessOf(role))[area], action);
}

// Reception and housekeeping are confined to their screens (a fixed rule in authenticate): only these areas work for them
export const CONFINED: Record<string, string[]> = {
  reception: ["hotel_rooms", "hotel_desk", "housekeeping", "hotel_money", "hotel_platform", "hotel_books", "hotel_refunds", "hotel_setup", "usd_rate", "sulimha_registers", "reprints"],
  housekeeping: ["housekeeping", "reprints"],
};

// Separation of duties (NIST static SoD, pairs): warned before saving, the admin may go ahead (logged)
export const SOD_PAIRS: { a: string; b: string; why: string }[] = [
  { a: "purchases", b: "suppliers", why: "the same person could add a supplier and enter (and pay) its bills" },
  { a: "hotel_money", b: "hotel_refunds", why: "the same person could take a guest's money and refund it" },
  { a: "receivables", b: "credit_control", why: "the same person could take receipts and change customers' credit terms" },
  { a: "expenses", b: "accounts", why: "the same person could enter expenses and post or correct the books" },
  { a: "cash_drawer", b: "settlements", why: "the same person could count the drawer and settle the card and QR money" },
];
export function sodWarnings(e: Effective): string[] {
  return SOD_PAIRS.filter(p => e[p.a]?.edit && e[p.b]?.edit).map(p => `${AREA.get(p.a)!.label} and ${AREA.get(p.b)!.label}: ${p.why}.`);
}

// Recommendations: the areas a role's pages call but its access does not cover (src/lib/access-deps.json, generated from
// the pages' code and checked by accessDeps.test.ts)
export type Recommendation = { area: string; level: Level; forArea: string; page: string; routes: string[] };
export function recommendationsFor(role: string, e: Effective): Recommendation[] {
  const out: Recommendation[] = [];
  const usable = (a: string) => !CONFINED[role] || CONFINED[role].includes(a);
  for (const [forArea, deps] of Object.entries(DEPS as Record<string, { page: string; needs: string[]; level: Level; routes: string[] }[]>)) {
    if (!e[forArea]?.view) continue;
    // Build 10: on a department's page, a route open to both departments needs that department's area
    const dept = /^(?:stock|ingredients)_(kitchen|drinks)$/.exec(forArea)?.[1];
    for (const d of deps) {
      if (d.level === "edit" && !e[forArea]?.edit) continue; // a page's changes matter only to a role that edits it
      const needs = dept && d.needs.some(n => n.endsWith(`_${dept}`)) ? d.needs.filter(n => !/_(kitchen|drinks)$/.test(n) || n.endsWith(`_${dept}`)) : d.needs;
      if (needs.some(n => (d.level === "edit" ? e[n]?.edit : e[n]?.view))) continue;
      const area = needs.find(usable);
      if (!area || out.some(r => r.area === area && r.level === d.level && r.forArea === forArea)) continue;
      out.push({ area, level: d.level, forArea, page: d.page, routes: d.routes });
    }
  }
  return out;
}

// Actions checked inside a handler instead of by the route table ("area.action"; the route-list test counts them as used)
export const HANDLER_ACTIONS: string[] = [
  // item-discounts: giving an item or a bill discount (PATCH /orders/:id/payment, PATCH /orders/:id/discount, the reverse route)
  "pos.pos_item_discount", "pos.pos_bill_discount",
  // 085: a reprint without an approval (POST /orders/:id/print-log and the hotel print routes; lib/reprints.ts)
  "reprints.reprint_direct",
  // Build 11: a stock change without a request (POST /inventory/:id/adjust, the stock field of PATCH /inventory/:id)
  "stock_kitchen.stock_direct_adjust", "stock_drinks.stock_direct_adjust",
  // moving an ingredient to the other department (PATCH /inventory/:id with a new department)
  "ingredients_kitchen.ingredients_move", "ingredients_drinks.ingredients_move",
  // Build 17: Sulimha's Purchase Register and VAT return downloads (GET /reports/export/:report, pdf = print, xlsx = export)
  "hotel_books.print", "hotel_books.export",
  // the last item of a KOT (POST /orders/:id/items/:itemId/remove)
  "pos.pos_last_item",
  // approving a purchase bill a kitchen or drinks role sent (routes/purchaseRequests.ts: the bill's department)
  "stock_kitchen.purchase_approve", "stock_drinks.purchase_approve",
  // cost and profit figures in the lists of these pages (middlewares/hideCosts.ts, stockCounts.ts, stays.ts; before: admin, accountant)
  "stock_kitchen.see_costs", "stock_drinks.see_costs", "order_log.see_costs", "hotel_rooms.see_costs",
  // a fine on a payslip (PATCH /payroll/payslips/:id with a fine)
  "payroll.payroll_fine",
  // a discount at admission (POST /school/enrolments) and a started batch's dates (PATCH /school/batches/:id)
  "school.school_discount", "school_setup.school_batch_dates",
  // Hotel: the clean-before-check-in override, an extra bed and a direct rate (routes/hotel.ts), the late charge and a discount
  // (POST /hotel/reservations/:id/charges)
  // Build 15: Start, Done and Ready (POST /hotel/rooms/:tableId/status, which also does Out of order) and an old stay closed with
  // service requests open (POST /stays/:id/close)
  "housekeeping.housekeeping_update", "hotel_desk.checkout_open_requests",
  "hotel_desk.override", "hotel_desk.extra_bed", "hotel_desk.rate_override", "hotel_money.late_charge", "hotel_money.hotel_discount", "hotel_money.owed_by",
  // TDS a customer withheld on a receipt (POST /receipts with a TDS amount)
  "receivables.receipt_tds",
  // the Owner page's sections (GET /owner/summary sends only the sections the role holds)
  "owner.owner_money", "owner.owner_school", "owner.owner_reminders",
  // an attendance comment on another person's record (POST and DELETE /staff/comments)
  "shifts.staff_others",
  // Hotel: who collects after check-out (PATCH /hotel/reservations/:id), removing a rate or mapping for good (DELETE ...?remove=1),
  // a room out of order or back in use (POST /hotel/rooms/:tableId/status)
  "hotel_desk.collect_after_checkout", "hotel_setup.setup_remove", "hotel_setup.room_out_of_order",
  // the cost per unit typed on an ingredient (POST and PATCH /inventory), per department
  "ingredients_kitchen.cost_set", "ingredients_drinks.cost_set",
  // the fee reports' Excel and PDF (GET /reports/export/:report for the school's reports; owner's decision 2, round 3)
  "school_reports.export",
];
// Build 11: may this request see cost figures? (authenticate keeps the role's access on the request)
export const STOCK_AREAS = ["stock_kitchen", "stock_drinks"];
export const seesCosts = (req: { user?: { role: string }; access?: Effective }, areas: string[]) =>
  req.user?.role === "admin" || areas.some(a => holds(req.access?.[a], "see_costs"));
// the same check as can(), without a database read (safe inside a transaction): from the access authenticate keeps on the request
export const mayReq = (req: { user?: { role: string }; access?: Effective }, area: string, action: string) =>
  req.user?.role === "admin" || holds(req.access?.[area], action);

// The decision for a request: null = allowed (or the handler decides), otherwise the refusal message
export async function decide(role: string, key: string): Promise<string | null> {
  if (role === "admin") return null;
  const spec = specOf(key);
  if (!spec) return "This action is not on the access list. Ask the admin.";
  if (spec === "fixed" || spec === "signedIn") return null;
  return decideFor(role, await accessOf(role), spec, isCustomRole(role) ? await roleLabel(role) : undefined);
}
// The same decision on a known access (tests compare it with the baseline for every route and role)
const VERB: Record<string, string> = { view: "open", add: "change", change: "change", delete: "delete in", print: "print from" };
export function decideFor(role: string, e: Effective, spec: { areas: string[]; action: string }, label = role.replace(/_/g, " ")): string | null {
  if (role === "admin" || spec.areas.some(area => holds(e[area], spec.action))) return null;
  const a = AREA.get(spec.areas[0]);
  const verb = VERB[spec.action] ?? `use "${ACTIONS[spec.action]?.label ?? spec.action}" on`;
  return `Your role (${label}) cannot ${verb} ${a?.label ?? "this page"}. Ask the admin.`;
}

// ── Build 10: kitchen and drinks stock ──
// Ingredients, waste and equipment are stored "kitchen" or "drink" (purchase requests "bar"): "kitchen" is kitchen stock and
// every other value drinks stock, as the old rule had it (the head chef was kept to "kitchen", the head barista off it).
export type Dept = "kitchen" | "drinks";
export const DEPTS: Dept[] = ["kitchen", "drinks"];
export const deptOf = (d: unknown): Dept => (d === "kitchen" ? "kitchen" : "drinks");
// null: allowed; otherwise the refusal. stock: counts and stock requests; ingredients: add and edit ingredients, waste, equipment
// Build 11: action = the page action needed (edit = the everyday work)
const DEPT_WORDS: Record<string, (d: string) => string> = {
  "ingredients.edit": d => `change ${d} ingredients, waste or equipment`, "ingredients.delete": d => `delete ${d} ingredients, waste or equipment`,
  "stock.edit": d => `count or request ${d} stock`, "stock.approve": d => `approve ${d} stock requests and counts`,
};
export async function deptRefusal(role: string, family: "stock" | "ingredients", department: unknown, action = "edit"): Promise<string | null> {
  const d = deptOf(department);
  if (await can(role, `${family}_${d}`, action)) return null;
  const what = DEPT_WORDS[`${family}.${action}`]?.(d) ?? `use "${ACTIONS[action]?.label ?? action}" on ${d} ${family}`;
  return `Your role cannot ${what}. Ask the admin.`;
}
// The departments a role sees on a stock list: null = all. A role that sees one department gets that department's rows only,
// whichever page asks; a role that sees none opened the list through another page's area (the ingredient list on Suppliers,
// the requests on the Dashboard) and gets all of it, as before the split.
export async function stockScope(role: string): Promise<Dept[] | null> {
  if (role === "admin") return null;
  const out: Dept[] = [];
  for (const d of DEPTS) if (await can(role, `stock_${d}`, "view")) out.push(d);
  return out.length === 1 ? out : null;
}
export const inScope = (scope: Dept[] | null, department: unknown) => !scope || scope.includes(deptOf(department));
// The same as a SQL condition on a department column (undefined = no condition)
export function deptSql(column: any, scope: Dept[] | null): SQL | undefined {
  if (!scope) return undefined;
  if (!scope.length) return sql`false`;
  return scope[0] === "kitchen" ? sql`${column} = 'kitchen'` : sql`${column} IS DISTINCT FROM 'kitchen'`;
}
