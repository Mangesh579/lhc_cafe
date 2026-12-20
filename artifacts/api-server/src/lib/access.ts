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
import { db, roleAreaAccessTable, accessBundlesTable, accessBundleAreasTable, accessBundleVersionsTable, roleBundlesTable } from "@workspace/db";

export type Level = "view" | "edit";
export type AreaDef = { key: string; label: string; group: string; levels: Level[]; view: string[]; edit: string[]; hint?: string };

// roles other than the admin; the admin always has everything
export const GRID_ROLES = ["accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"] as const;
const AC = "accountant", S = "supervisor", ST = "staff", HC = "head_chef", HB = "head_barista", R = "reception", HK = "housekeeping";
const CAFE = [AC, S, ST, HC, HB];

export const AREAS: AreaDef[] = [
  { key: "owner", label: "Owner page", group: "Today", levels: ["view"], view: [AC, S, HB], edit: [] },
  { key: "dashboard", label: "Dashboard", group: "Today", levels: ["view"], view: CAFE, edit: [] },
  { key: "pos", label: "POS and Active Orders", group: "Today", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB] },
  { key: "order_log", label: "Order Log", group: "Today", levels: ["view"], view: CAFE, edit: [] },
  { key: "cash_drawer", label: "Cash Drawer", group: "Today", levels: ["view", "edit"], view: [AC, S, HB], edit: [AC, S, HB] },
  { key: "hotel_rooms", label: "Hotel: rooms and stay history (read)", group: "Hotel", levels: ["view"], view: [AC, S, ST, HC, HB, R], edit: [] },
  { key: "hotel_desk", label: "Hotel: bookings, check-in and check-out", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [S, R] },
  { key: "housekeeping", label: "Hotel: housekeeping", group: "Hotel", levels: ["view"], view: [AC, S, R, HK], edit: [], hint: "Who may press Start, Done and Ready stays fixed (reception, supervisor, admin, housekeeping)." },
  { key: "hotel_money", label: "Hotel: folio, payments and invoices", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [AC, S, R] },
  { key: "hotel_platform", label: "Hotel: platform receivables, settlements and commissions", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [AC], hint: "Voids stay with the admin and the accountant." },
  { key: "hotel_books", label: "Hotel: Accounts (Sulimha's books)", group: "Hotel", levels: ["view", "edit"], view: [AC], edit: [AC], hint: "Sulimha Durbar's own books, separate from LHC's. Voids, the chart approval and chart decisions stay fixed rules." },
  { key: "hotel_refunds", label: "Hotel: refunds and kept deposits", group: "Hotel", levels: ["edit"], view: [], edit: [S] },
  { key: "hotel_setup", label: "Hotel: settings, rates, channels, charges, blocks", group: "Hotel", levels: ["edit"], view: [], edit: [], hint: "Sulimha's VAT switch stays the admin's." },
  { key: "usd_rate", label: "Hotel: USD rate", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [AC] },
  { key: "sulimha_registers", label: "Hotel: Sulimha registers", group: "Hotel", levels: ["view"], view: [AC], edit: [] },
  { key: "menu", label: "Menu (items, recipes, categories)", group: "Stock & menu", levels: ["view", "edit"], view: [S], edit: [S] },
  // Build 10 (phase 1 of finer access): kitchen and drinks stock are separate areas, so any role can be given either side.
  // The defaults are the old ones: every café role views, counts and requests both; the supervisor adds and edits both, the
  // head chef the kitchen's and the head barista the drinks' (the old fixed department rule, now in the grid).
  { key: "stock_kitchen", label: "Kitchen stock: view, stock counts, stock requests", group: "Stock & menu", levels: ["view", "edit"], view: CAFE, edit: CAFE, hint: "Edit here is for counts and stock requests. Adding and editing kitchen ingredients is its own line below." },
  { key: "stock_drinks", label: "Drinks stock: view, stock counts, stock requests", group: "Stock & menu", levels: ["view", "edit"], view: CAFE, edit: CAFE, hint: "Edit here is for counts and stock requests. Adding and editing drinks ingredients is its own line below." },
  { key: "ingredients_kitchen", label: "Kitchen ingredients, waste and equipment: add and edit", group: "Stock & menu", levels: ["edit"], view: [], edit: [S, HC], hint: "Removing stays the admin's. Give it with Kitchen stock, so the list shows." },
  { key: "ingredients_drinks", label: "Drinks ingredients, waste and equipment: add and edit", group: "Stock & menu", levels: ["edit"], view: [], edit: [S, HB], hint: "Removing stays the admin's. Give it with Drinks stock, so the list shows." },
  { key: "tables", label: "Tables", group: "Stock & menu", levels: ["view", "edit"], view: [S], edit: [S] },
  { key: "suppliers", label: "Suppliers and ingredient links", group: "Stock & menu", levels: ["view", "edit"], view: [AC, S, HC, HB], edit: [AC] },
  { key: "purchases", label: "Purchase bills, supplier payments, debit notes", group: "Stock & menu", levels: ["view", "edit"], view: [AC], edit: [AC] },
  { key: "loyalty", label: "Loyalty customers", group: "People & school", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB] },
  { key: "events", label: "Events rewards (social posts)", group: "People & school", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB], hint: "Verify a guest's post and give the reward on a bill. Editing the rewards and rules and voiding a claim stay the admin's." },
  { key: "customer_records", label: "Archive, promote or delete customers", group: "People & school", levels: ["edit"], view: [], edit: [S] },
  { key: "school", label: "School: students and enrolments", group: "People & school", levels: ["view", "edit"], view: [AC, S, HB], edit: [S, HB] },
  { key: "school_setup", label: "School: courses and batches", group: "People & school", levels: ["edit"], view: [], edit: [HB] },
  { key: "school_reports", label: "School: fee reports", group: "People & school", levels: ["view"], view: [AC, HB], edit: [] },
  { key: "staff", label: "Staff: attendance and comments", group: "People & school", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB] },
  { key: "shifts", label: "Staff: members list", group: "People & school", levels: ["view"], view: [S], edit: [] },
  { key: "expenses", label: "Expenses", group: "Money", levels: ["view", "edit"], view: [AC], edit: [AC] },
  { key: "ledgers", label: "Ledgers", group: "Money", levels: ["view"], view: [AC, S], edit: [] },
  { key: "receivables", label: "Receivables and receipts", group: "Money", levels: ["view", "edit"], view: [AC, S, HB], edit: [AC, S, HB] },
  { key: "credit_control", label: "Receivables: PAN, terms and settings", group: "Money", levels: ["edit"], view: [], edit: [AC] },
  { key: "settlements", label: "Settlements", group: "Money", levels: ["view", "edit"], view: [AC, S], edit: [AC] },
  { key: "accounts", label: "Accounting: accounts, journals, posting", group: "Money", levels: ["view", "edit"], view: [AC], edit: [AC] },
  { key: "reports", label: "Reports", group: "Money", levels: ["view"], view: [AC], edit: [] },
  { key: "taxes", label: "VAT and TDS payments", group: "Money", levels: ["view", "edit"], view: [AC], edit: [AC] },
];
export const AREA = new Map(AREAS.map(a => [a.key, a]));

// Fixed in code (owner's answer 3): shown on the screen, never in the grid
export const FIXED_RULES = [
  "Users page and logins: the admin",
  "Salaries and payroll: the admin and the accountant (approving, voiding and employee changes: the admin)",
  "Voids, reversals, cancelled and re-issued invoices, credit notes and their voids",
  "The VAT switches (LHC and Sulimha) and the abbreviated-invoice limit",
  "Month close and reopen, reopening a posted day, confirming opening balances",
  "Reprints and the print log (the admin)",
  "Cost and profit figures (the admin and the accountant)",
  "The Owner page's money sections per role",
  "Admin-only actions: deleting records, approving stock requests, loyalty points by hand, retiring menu items",
  "Hotel rules: a room not Ready at check-in, an extra bed, a rate that differs from the rate table, discounts and reversals on a folio",
  "Reception and housekeeping see only their hotel screens",
];

type Spec = { areas: string[]; level: Level } | "fixed" | "signedIn";
const v = (...areas: string[]): Spec => ({ areas, level: "view" });
const e = (...areas: string[]): Spec => ({ areas, level: "edit" });
// Build 10: a stock route opens with either department's area; the handler then keeps the role to its department(s)
const STOCK_VIEW = ["stock_kitchen", "stock_drinks"], ING = ["ingredients_kitchen", "ingredients_drinks"];

// Every API route ("METHOD /express/path") and its rule. A read that another page's screens need just to show themselves
// (a supplier list on Inventory, the TDS types on Expenses) lists that page's area too (owner, 2026-12-03, least
// privilege: the list, not the whole page); a feature of another page (taking a payment, credit terms) does not, and is
// suggested in Users > Page access instead.
export const ROUTE_ACCESS: Record<string, Spec> = {
  // auth and system
  "GET /auth/me": "signedIn", "GET /healthz": "signedIn", "GET /speed/ping": "signedIn",
  "GET /auth/users": "fixed", "POST /auth/users": "fixed", "PATCH /auth/users/:id": "fixed", "DELETE /auth/users/:id": "fixed", "POST /auth/users/:id/reset-password": "fixed",
  "GET /auth/access": "fixed", "POST /auth/bundles": "fixed", "PATCH /auth/bundles/:id": "fixed", "DELETE /auth/bundles/:id": "fixed",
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
  "GET /orders": v("pos", "order_log"), "GET /orders/:id": v("pos", "order_log"), "GET /orders/:id/corrections": v("pos", "order_log"), "GET /orders/:id/vat-preview": v("pos", "order_log", "school"), "GET /orders-signal": v("pos", "order_log"),
  "POST /orders": e("pos"), "PATCH /orders/:id/customer": e("pos"), "PATCH /orders/:id/discount": e("pos"), "PATCH /orders/:id/notes": e("pos"), "PATCH /orders/:id/payment": e("pos"),
  "PATCH /orders/:id/status": e("pos"), "PATCH /orders/:id/table": e("pos"),
  "PATCH /orders/:id/cancel": "fixed", "POST /orders/:id/corrections": "fixed", "POST /orders/:id/kots/:kot/cancel": "fixed", "POST /orders/:id/print-log": "fixed", "POST /orders/:id/items/:itemId/remove": "fixed",
  "GET /order-corrections": "fixed", "GET /bill-print-logs": "fixed",
  "GET /table-requests": v("pos", "order_log"), "PATCH /table-requests/:id/resolve": e("pos"),
  "GET /tables": v("pos", "tables", "order_log"), "PATCH /tables/:id/occupy": e("pos"), "POST /tables": e("tables"), "DELETE /tables/:id": e("tables"), "PATCH /tables/:id/rename": e("tables"),
  "GET /cash/day": v("cash_drawer"), "GET /cash/history": v("cash_drawer"), "POST /cash/open": e("cash_drawer"), "POST /cash/close": e("cash_drawer"), "POST /cash/movements": e("cash_drawer"), "POST /cash/payout": e("cash_drawer"),
  "POST /cash/movements/:id/void": "fixed", "POST /cash/reopen": "fixed", "POST /cash/opening": "fixed",
  // hotel
  "GET /stays": v("hotel_rooms", "pos"), "GET /stays/:id": v("hotel_rooms", "pos"), "GET /stays/rooms": v("hotel_rooms", "pos"),
  "GET /stays/:id/history": v("hotel_desk"), "GET /stays/guests": v("hotel_desk"),
  "POST /stays": e("hotel_desk"), "PATCH /stays/:id": e("hotel_desk"), "POST /stays/:id/close": e("hotel_desk"), "POST /stays/:id/cancel": e("hotel_desk"), "POST /stays/guests/:customerId/promote": e("hotel_desk"),
  "POST /stays/:id/bill": v("hotel_desk", "receivables"), "PATCH /stays-settings": e("hotel_setup"),
  "GET /hotel/setup": v("hotel_desk", "housekeeping", "hotel_money"), "GET /hotel/today": v("hotel_desk"), "GET /hotel/calendar": v("hotel_desk"), "GET /hotel/availability": v("hotel_desk"),
  "GET /hotel/reservations": v("hotel_desk"), "GET /hotel/reservations/:id": v("hotel_desk"),
  "POST /hotel/reservations": e("hotel_desk"), "PATCH /hotel/reservations/:id": e("hotel_desk"), "POST /hotel/reservations/:id/dates": e("hotel_desk"), "POST /hotel/reservations/:id/move": e("hotel_desk"),
  "POST /hotel/reservations/:id/check-in": e("hotel_desk"), "POST /hotel/reservations/:id/cancel": e("hotel_desk"), "POST /hotel/reservations/:id/no-show": e("hotel_desk"), "POST /hotel/reservations/:id/reinstate": e("hotel_desk"), "POST /hotel/reservations/:id/rate": e("hotel_desk"),
  "GET /hotel/housekeeping": v("housekeeping"), "POST /hotel/rooms/:tableId/status": "fixed",
  "POST /hotel/blocks": e("hotel_setup"), "POST /hotel/blocks/:id/release": e("hotel_setup"), "POST /hotel/room-types": e("hotel_setup"), "PATCH /hotel/room-types/:id": e("hotel_setup"),
  "PATCH /hotel/rooms/:tableId": e("hotel_setup"), "POST /hotel/seasons": e("hotel_setup"), "PATCH /hotel/seasons/:id": e("hotel_setup"), "POST /hotel/rates": e("hotel_setup"), "DELETE /hotel/rates/:id": e("hotel_setup"),
  "POST /hotel/channels": e("hotel_setup"), "PATCH /hotel/channels/:id": e("hotel_setup"), "POST /hotel/channel-room-map": e("hotel_setup"), "DELETE /hotel/channel-room-map/:id": e("hotel_setup"),
  "PATCH /hotel/settings": e("hotel_setup"), "POST /hotel/charge-items": e("hotel_setup"), "PATCH /hotel/charge-items/:id": e("hotel_setup"),
  "GET /hotel/fx": v("usd_rate"), "POST /hotel/fx": e("usd_rate"), "POST /hotel/fx/fetch": e("usd_rate"),
  "GET /hotel/reservations/:id/folio": v("hotel_money"), "GET /hotel/invoices/:id": v("hotel_money"), "GET /hotel/charge-items": v("hotel_money"),
  "POST /hotel/reservations/:id/folio-lines": e("hotel_money"), "POST /hotel/reservations/:id/payments": e("hotel_money"), "POST /hotel/reservations/:id/invoice": e("hotel_money"),
  "POST /hotel/invoices/:id/print": e("hotel_money"), "POST /hotel/credit-notes/:id/print": e("hotel_money"), "POST /hotel/payments/:id/print": e("hotel_money"), "POST /hotel/reservations/:id/statement": e("hotel_money"),
  "POST /hotel/reservations/:id/refund": e("hotel_refunds"), "POST /hotel/reservations/:id/forfeit": e("hotel_refunds"),
  // H4 calendar sync (owner, 2026-12-03): the admin's links and feeds; reception's imported bookings, conflicts and holds
  "GET /hotel/ical": v("hotel_desk", "hotel_setup"), "GET /hotel/ical/feeds/:id/events": v("hotel_desk", "hotel_setup"), "PATCH /hotel/ical/settings": e("hotel_setup"),
  "POST /hotel/ical/exports": e("hotel_setup"), "POST /hotel/ical/exports/:id/rotate": e("hotel_setup"), "POST /hotel/ical/exports/:id/revoke": e("hotel_setup"),
  "POST /hotel/ical/feeds": e("hotel_setup"), "PATCH /hotel/ical/feeds/:id": e("hotel_setup"), "POST /hotel/ical/feeds/:id/fetch": e("hotel_setup"),
  "POST /hotel/ical/conflicts/:id/resolve": e("hotel_desk"), "POST /hotel/ical/events/:id/ignore": e("hotel_desk"), "POST /hotel/ical/events/:id/booking": e("hotel_desk"),
  "POST /hotel/reservations/:id/complete": e("hotel_desk"), "POST /hotel/reservations/:id/platform-alert": e("hotel_desk"), "POST /hotel/reservations/:id/manual-close": e("hotel_desk"),
  // migration 039: room service and amenities (a charge item's folio line also needs hotel_money edit, checked in the route)
  "GET /hotel/reservations/:id/requests": v("hotel_desk"), "POST /hotel/reservations/:id/requests": e("hotel_desk"), "POST /hotel/requests/:id/deliver": e("hotel_desk"),
  "POST /hotel/requests/:id/cancel": e("hotel_desk"), "PATCH /hotel/reservations/:id/room-note": e("hotel_desk"), "GET /hotel/requests/open": v("hotel_desk"),
  // migration 040: the sheet import, admin only (requireAdmin in the routes)
  "GET /hotel/import": "fixed", "POST /hotel/import/dry-run": "fixed", "GET /hotel/import/:id": "fixed", "PATCH /hotel/import/:id/rows/:row": "fixed",
  "PUT /hotel/import/mappings": "fixed", "POST /hotel/import/:id/confirm": "fixed",
  // migration 044 (owner, 2026-12-06): paying later, platform settlements and commissions; front desk views only
  "GET /hotel/platform-receivables": v("hotel_platform"), "GET /hotel/platform-settlements": v("hotel_platform"), "GET /hotel/commissions": v("hotel_platform"),
  "POST /hotel/platform-settlements": e("hotel_platform"), "POST /hotel/commissions/:id/pay": e("hotel_platform"),
  "POST /hotel/commissions": "fixed", // migration 045: a commission typed by hand stays the admin's and the accountant's
  "POST /hotel/platform-settlements/:id/print": e("hotel_platform"), "POST /hotel/commissions/:id/print": e("hotel_platform"),
  "POST /hotel/platform-settlements/:id/void": "fixed", "POST /hotel/commissions/:id/void": "fixed",
  "GET /hotel/payment-states": v("hotel_desk", "hotel_money", "hotel_platform"),
  // H2b slice 2: Sulimha's books (Hotel > Accounts), and the front desk's device settlements and cash counts
  "GET /hotel/books/settings": v("hotel_books"), "GET /hotel/books/days": v("hotel_books"), "GET /hotel/books/days/:day": v("hotel_books"),
  "POST /hotel/books/days/:day/post": e("hotel_books"), "GET /hotel/books/trial-balance": v("hotel_books"), "GET /hotel/books/audit-trail": v("hotel_books"), "GET /hotel/books/profit-loss": v("hotel_books"), "GET /hotel/books/balance-sheet": v("hotel_books"),
  "GET /hotel/books/accounts": v("hotel_books"), "POST /hotel/books/accounts": e("hotel_books"), "PATCH /hotel/books/accounts/:code": e("hotel_books"), "DELETE /hotel/books/accounts/:code": e("hotel_books"),
  "POST /hotel/books/accounts/:code/requests": e("hotel_books"), "POST /hotel/books/requests/:id/decide": "fixed", "POST /hotel/books/chart/approve": "fixed", "POST /hotel/books/lhc-links/:id/journal": "fixed",
  "GET /hotel/books/opening": v("hotel_books"), "POST /hotel/books/opening/fill": e("hotel_books"), "POST /hotel/books/opening/lines": e("hotel_books"), "DELETE /hotel/books/opening/lines/:id": e("hotel_books"),
  "POST /hotel/books/opening/confirm": "fixed", "POST /hotel/books/opening/reopen": "fixed",
  "GET /hotel/device-settlements": v("hotel_money", "hotel_books"), "POST /hotel/device-settlements": e("hotel_money"), "POST /hotel/device-settlements/:id/void": "fixed", "POST /hotel/device-settlements/:id/print": e("hotel_money"),
  "GET /hotel/cash-counts": v("hotel_money", "hotel_books"), "POST /hotel/cash-counts": e("hotel_money"), "POST /hotel/cash-counts/:id/void": "fixed",
  "POST /hotel/folio-lines/:id/reverse": "fixed", "POST /hotel/invoices/:id/credit-notes": "fixed", "POST /hotel/payments/:id/void": "fixed", "POST /hotel/reservations/:id/owed-by": "fixed", "GET /hotel/charge-items-plus-vat": "fixed",
  // counter sales (migration 051): seen with the hotel's money; recorded by reception and the admin only (the handler decides)
  "GET /hotel/counter-sales": v("hotel_money"), "GET /hotel/counter-sales/:id": v("hotel_money"), "POST /hotel/counter-sales": "fixed", "POST /hotel/charge-items-plus-vat": "fixed",
  // stock and menu
  "GET /menu-items": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-items/:id": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-items/:id/recipes": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-categories": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-changelog": v("pos", "menu", ...STOCK_VIEW, "order_log"), "GET /menu-gaps/no-ingredients": v("pos", "menu", ...STOCK_VIEW, "order_log"),
  "PATCH /menu-items/:id": "fixed",
  "POST /menu-items": e("menu"), "DELETE /menu-items/:id": e("menu"), "POST /menu-items/:id/recipes": e("menu"), "PATCH /menu-items/:id/recipes/:ingredientId": e("menu"), "DELETE /menu-items/:id/recipes/:ingredientId": e("menu"),
  "POST /menu-categories": e("menu"), "PATCH /menu-categories/:id": e("menu"), "DELETE /menu-categories/:id": e("menu"),
  "GET /menu-items/:id/costing": "fixed", "POST /menu-items/:id/retire": "fixed", "POST /menu-items/:id/restore": "fixed",
  "GET /inventory": v(...STOCK_VIEW, "owner", "suppliers", "purchases"), "GET /inventory/components": v(...STOCK_VIEW), "GET /inventory/export-data": v(...STOCK_VIEW), "GET /inventory/logs": v(...STOCK_VIEW), "GET /inventory/requests": v(...STOCK_VIEW, "dashboard"),
  // migration 042: the Stock Log by date, the summary, counts (anyone with Inventory edit counts; the admin decides and sets tolerances)
  "GET /inventory/stock-log": v(...STOCK_VIEW), "GET /inventory/stock-log/export": v(...STOCK_VIEW), "GET /inventory/summary": v(...STOCK_VIEW), "GET /inventory/counts": v(...STOCK_VIEW, "dashboard"),
  "GET /inventory/count-status": v(...STOCK_VIEW, "dashboard"), "POST /inventory/:id/count": e(...STOCK_VIEW), "POST /inventory/counts/:id/approve": "fixed", "POST /inventory/counts/:id/reject": "fixed",
  "POST /inventory/counts/:id/review": "fixed", "PATCH /inventory/:id/count-settings": "fixed",
  "GET /inventory/unlinked": v(...STOCK_VIEW), "GET /inventory/usage-map": v(...STOCK_VIEW), "GET /inventory/usage-report": v(...STOCK_VIEW),
  "POST /inventory": e(...ING), "PATCH /inventory/:id": e(...ING), "POST /inventory/:id/adjust": e(...ING), "POST /inventory/requests/:id/cancel": e(...STOCK_VIEW), "PUT /inventory/:id/components": e(...ING),
  "DELETE /inventory/:id": "fixed", "POST /inventory/requests/:id/approve": "fixed", "POST /inventory/requests/:id/reject": "fixed", "POST /inventory/:id/purchase": e("purchases"),
  "GET /waste": v(...STOCK_VIEW), "GET /waste/monthly-report": v(...STOCK_VIEW), "POST /waste": e(...ING), "DELETE /waste/:id": "fixed",
  "GET /equipment": v(...STOCK_VIEW), "GET /equipment/logs": v(...STOCK_VIEW), "POST /equipment": e(...ING), "PATCH /equipment/:id": e(...ING), "POST /equipment/:id/log": e(...ING), "DELETE /equipment/:id": "fixed",
  "GET /suppliers": v("suppliers", ...STOCK_VIEW, "owner", "purchases", "accounts"), "GET /ingredient-suppliers": v("suppliers"), "GET /ingredient-suppliers/unmapped": v("suppliers", ...STOCK_VIEW),
  "POST /suppliers": e("suppliers"), "PATCH /suppliers/:id": e("suppliers"), "POST /ingredient-suppliers": e("suppliers"), "DELETE /ingredient-suppliers/:id": e("suppliers"),
  "GET /suppliers/:id/ledger": v("purchases"), "GET /price-history": v("purchases"), "GET /payables/aging": v("purchases"), "GET /payables/settings": v("purchases"), "PATCH /payables/settings": e("purchases"),
  "GET /purchase-bills": v("purchases"), "GET /purchase-bills/:id": v("purchases"), "GET /purchase-bills/:id/returnable": v("purchases"), "GET /purchase-bills/check": v("purchases", ...STOCK_VIEW), "POST /purchase-bills": e("purchases"),
  "POST /purchase-bills/:id/void": "fixed",
  // migration 043: the head chef / head barista send a bill for approval; the admin, accountant or a supervisor decide (role rules in the routes)
  "POST /purchase-bills/requests": "fixed", "GET /purchase-bills/requests": "fixed", "POST /purchase-bills/requests/:id/approve": "fixed",
  "POST /purchase-bills/requests/:id/reject": "fixed", "POST /purchase-bills/requests/:id/cancel": "fixed",
  "GET /supplier-payments": v("purchases"), "GET /supplier-payments/:id": v("purchases"), "POST /supplier-payments": e("purchases"), "POST /supplier-payments/:id/allocate": e("purchases"), "POST /supplier-payments/:id/void": "fixed",
  "GET /debit-notes": v("purchases"), "GET /debit-notes/:id": v("purchases"), "POST /debit-notes": e("purchases"), "POST /debit-notes/:id/allocate": e("purchases"), "POST /debit-notes/:id/void": "fixed",
  // people and school
  "GET /loyalty/customers": v("loyalty", "pos", "order_log", "receivables"), "POST /loyalty/customers": e("loyalty", "pos"), "PATCH /loyalty/customers/:id": e("loyalty", "pos"), "GET /loyalty/customers/:id/orders": v("loyalty", "pos", "order_log", "receivables"),
  "GET /loyalty/customers/:id/point-logs": v("loyalty", "pos", "order_log", "receivables"), "GET /loyalty/point-logs": v("loyalty", "pos", "order_log", "receivables"), "GET /loyalty/redemption-logs": v("loyalty", "pos", "order_log", "receivables"),
  "POST /loyalty/customers/:id/archive": e("customer_records"), "POST /loyalty/customers/:id/unarchive": e("customer_records"), "POST /loyalty/customers/:id/promote": e("customer_records"), "DELETE /loyalty/customers/:id": e("customer_records"),
  "POST /loyalty/customers/:id/points": "fixed",
  // migration 041: the reward levels; seen with Loyalty or POS (redeeming at the till), edited by the admin only
  "GET /loyalty/rewards": v("loyalty", "pos"), "POST /loyalty/rewards": "fixed", "PATCH /loyalty/rewards/:id": "fixed",
  // Events rewards (migration 052): verify and give with the Events area; the admin edits the rewards and the rules and voids
  "GET /events/rewards": v("events"), "POST /events/rewards": "fixed", "PATCH /events/rewards/:id": "fixed", "PUT /events/rules": "fixed", "PUT /events/steps": "fixed",
  "GET /events/guests": v("events"), "POST /events/proofs": e("events"), "POST /events/claims/check": v("events"), "POST /events/claims": e("events"), "GET /events/claims": v("events"),
  "GET /events/claims/:id/proof": v("events"), "POST /events/claims/:id/give": e("events"), "POST /events/claims/:id/void": "fixed",
  "GET /school/courses": v("school"), "GET /school/batches": v("school"), "GET /school/enrolments": v("school"), "GET /school/enrolments/:id": v("school"), "GET /school/credit-notes": v("school"), "GET /school/refunds": v("school"),
  "POST /school/enrolments": e("school"),
  "POST /school/courses": e("school_setup"), "PATCH /school/courses/:id": e("school_setup"), "POST /school/batches": e("school_setup"), "PATCH /school/batches/:id": e("school_setup"), "POST /school/enrolments/:id/complete": e("school_setup"),
  "GET /school/enrolments/:id/withdrawal": "fixed", "GET /school/refundable": "fixed", "POST /school/enrolments/:id/cancel": "fixed", "POST /school/enrolments/:id/withdraw": "fixed", "POST /school/refunds": "fixed",
  "POST /school/credit-notes/:id/void": "fixed", "POST /school/enrolments/:id/adjust": "fixed", "POST /school/fee-invoices/:id/void": "fixed", "POST /school/refunds/:id/void": "fixed",
  "GET /reports/fees-due": v("school_reports"), "GET /reports/fees-collected": v("school_reports"), "GET /reports/batch-fees": v("school_reports"), "GET /reports/advance-course-fees": v("school_reports"),
  "GET /staff/comments": v("staff"), "POST /staff/comments": e("staff"), "DELETE /staff/comments/:id": e("staff"), "GET /staff/punches": v("staff"), "POST /staff/punch": e("staff"), "GET /staff/shifts": v("staff"),
  "GET /staff/members": v("shifts"), "PUT /staff/shifts/:userId": "fixed",
  "GET /accounts": "fixed", "PATCH /accounts/:id": "fixed", "GET /accounts/customers": "fixed",
  "GET /accounts/conversion-preview": "fixed", "GET /accounts/conversions": "fixed", "GET /accounts/conversion/customers/:id/preview": "fixed", "POST /accounts/conversion/customers/:id/convert": "fixed",
  // money
  "GET /expenses": v("expenses"), "GET /expenses/summary": v("expenses"), "GET /expenses/:id/attachments": v("expenses"), "GET /expenses/:id/history": v("expenses"), "GET /expenses/attachments/:aid/file": v("expenses"),
  "POST /expenses": e("expenses"), "PATCH /expenses/:id": e("expenses"), "POST /expenses/:id/attachments": e("expenses"), "DELETE /expenses/attachments/:aid": e("expenses"), "POST /expenses/copy-recurring": e("expenses"),
  "POST /expenses/:id/void": "fixed",
  "GET /ledger/collections": v("ledgers"), "GET /ledger/mode": v("ledgers"),
  "GET /receivables/customers": v("receivables"), "GET /receivables/customers/:id": v("receivables"), "GET /receivables/invoices/:orderId": v("receivables"), "GET /receivables/open-invoices": v("receivables"),
  "GET /receivables/overdue": v("receivables"), "GET /receivables/settings": v("receivables"), "GET /receivables/customers/:id/summary": v("receivables", "pos"),
  "GET /receipts": v("receivables"), "GET /receipts/:id": v("receivables"), "POST /receipts": e("receivables"), "POST /receipts/:id/allocate": e("receivables"), "GET /credit-notes": v("receivables"),
  "POST /receipts/:id/void": "fixed", "POST /credit-notes": "fixed", "POST /credit-notes/:id/void": "fixed", "POST /receivables/invoices/:orderId/cancel": "fixed", "POST /receivables/invoices/:orderId/move": "fixed",
  "PATCH /receivables/customers/:id/pan": e("credit_control"), "PATCH /receivables/customers/:id/terms": e("credit_control"), "PATCH /receivables/receipts/:id/tds-reference": e("credit_control"), "PATCH /receivables/settings": e("credit_control"),
  "GET /settlements": v("settlements"), "GET /settlements/preview": v("settlements"), "POST /settlements": e("settlements"), "PATCH /settlements/settings": e("settlements"), "POST /settlements/:id/void": "fixed",
  "GET /tax-payments": v("taxes"), "GET /tax-payments/suggest": v("taxes"), "GET /tax-payments/vat-suggest": v("taxes"), "POST /tax-payments": e("taxes"), "POST /tax-payments/:id/void": "fixed",
  "POST /opening-bills": e("accounts"),
  "GET /costing/break-even": "fixed", "GET /costing/config": "fixed", "GET /costing/menu-summary": "fixed", "GET /costing/month-summary": "fixed", "GET /costing/pnl": "fixed", "GET /costing/pnl-year": "fixed",
  "GET /costing/rates": "fixed", "POST /costing/profiles": "fixed", "PATCH /costing/profiles/:id": "fixed", "DELETE /costing/profiles/:id": "fixed", "POST /costing/resources": "fixed", "PATCH /costing/resources/:id": "fixed",
  "DELETE /costing/resources/:id": "fixed", "POST /costing/seed-defaults": "fixed", "PUT /costing/assign-profile": "fixed", "PUT /costing/settings": "fixed",
  "GET /profit/daily": "fixed", "POST /profit/recalculate": "fixed", "GET /profit/net-daily": "fixed",
  "GET /payroll/advances": "fixed", "GET /payroll/employees": "fixed", "GET /payroll/employees/:id": "fixed", "GET /payroll/payments": "fixed", "GET /payroll/register": "fixed",
  "GET /payroll/reports/salary-tds": "fixed", "GET /payroll/reports/ssf": "fixed", "GET /payroll/rules": "fixed", "GET /payroll/runs": "fixed", "PATCH /payroll/payslips/:id": "fixed",
  "PATCH /payroll/rules/:code": "fixed", "POST /payroll/advances": "fixed", "POST /payroll/payments": "fixed", "POST /payroll/rules/:code/confirm": "fixed", "POST /payroll/runs": "fixed",
  "POST /payroll/runs/:id/refresh": "fixed", "POST /payroll/slabs": "fixed", "POST /payroll/slabs/:id/confirm": "fixed", "PATCH /payroll/employees/:id": "fixed", "POST /payroll/advances/:id/void": "fixed",
  "POST /payroll/employees": "fixed", "POST /payroll/employees/:id/structures": "fixed", "PATCH /payroll/structures/:id": "fixed", "POST /payroll/no-payroll": "fixed", "POST /payroll/payments/:id/void": "fixed",
  "POST /payroll/runs/:id/approve": "fixed", "POST /payroll/runs/:id/reopen": "fixed",
};
// the gl and reports routes: all the accountant's area, except the fixed ones below (listed by pattern to keep the map short)
const GL_FIXED = new Set(["POST /gl/opening/reopen", "PATCH /gl/report-settings", "POST /gl/days/:day/reopen", "POST /gl/months/:y/:m/reopen", "POST /gl/months/:y/:m/close", "POST /gl/opening/confirm", "PATCH /gl/settings"]);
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
  if (path.startsWith("/gl/")) return GL_FIXED.has(key) ? "fixed" : method === "GET" ? v("accounts") : e("accounts");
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
export type Levels = Record<string, Level>; // area -> view | edit
export type Effective = Record<string, { view: boolean; edit: boolean }>;
export const BUNDLES_PER_ROLE = 10;

export function builtinAreas(key: string): Levels {
  const role = key.slice(4);
  const out: Levels = {};
  for (const a of AREAS) { const d = defaultOf(role, a); if (d.edit) out[a.key] = "edit"; else if (d.view) out[a.key] = "view"; }
  return out;
}
export const levelsHash = (l: Levels) => Object.keys(l).sort().map(k => `${k}:${l[k]}`).join(",");
export function defaultOf(role: string, area: AreaDef) {
  const edit = area.levels.includes("edit") && area.edit.includes(role);
  return { view: edit || (area.levels.includes("view") && area.view.includes(role)), edit };
}
export function effectiveOf(bundles: Levels[]): Effective {
  const out: Effective = {};
  for (const a of AREAS) {
    const edit = a.levels.includes("edit") && bundles.some(b => b[a.key] === "edit");
    out[a.key] = { view: edit || (a.levels.includes("view") && bundles.some(b => b[a.key] === "view" || b[a.key] === "edit")), edit };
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

type State = { bundles: Map<number, { id: number; builtinKey: string | null; name: string; areas: Levels; raw?: Levels }>; roles: Map<string, number[]>; legacy: Map<string, { view: boolean; edit: boolean }> };
let cache: { at: number; state: State } | null = null;
const TTL = 10_000;
export function clearAccessCache() { cache = null; }
let converted = false;
export const __resetConversionForTests = () => { converted = false; };

export async function loadState(ex: any = db): Promise<State> {
  if (ex === db && cache && Date.now() - cache.at < TTL) return cache.state;
  if (!converted && ex === db) { converted = true; await convertAdjustedRoles().catch(() => { converted = false; }); }
  const [bs, areas, rb, legacy] = await Promise.all([ex.select().from(accessBundlesTable), ex.select().from(accessBundleAreasTable), ex.select().from(roleBundlesTable), ex.select().from(roleAreaAccessTable)]);
  const bundles: State["bundles"] = new Map(bs.map((b: any) => [b.id, { id: b.id, builtinKey: b.builtinKey, name: b.name, areas: b.builtinKey ? builtinAreas(b.builtinKey) : {} }]));
  for (const r of areas) { const b = bundles.get(r.bundleId); if (b && !b.builtinKey) b.areas[r.area] = r.level as Level; }
  for (const b of bundles.values()) if (!b.builtinKey) { b.raw = b.areas; b.areas = splitLevels(b.areas); }
  const roles = new Map<string, number[]>();
  for (const r of rb) roles.set(r.role, [...(roles.get(r.role) ?? []), r.bundleId]);
  const state = { bundles, roles, legacy: legacyMap(legacy) };
  if (ex === db) cache = { at: Date.now(), state };
  return state;
}
export function effectiveFrom(state: State, role: string, override?: number[]): Effective {
  if (role === "admin") return Object.fromEntries(AREAS.map(a => [a.key, { view: true, edit: a.levels.includes("edit") }]));
  const ids = override ?? state.roles.get(role);
  if (!ids) return Object.fromEntries(AREAS.map(a => [a.key, state.legacy.get(`${role}:${a.key}`) ?? defaultOf(role, a)]));
  return effectiveOf(ids.map(id => { const b = state.bundles.get(id); return b?.raw ? splitLevels(b.raw, role) : b?.areas ?? {}; }));
}

// Once, on start-up after migration 036: a role the admin had adjusted in the old grid gets "<Role> (custom)" holding
// exactly its access then, so nothing changes for it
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
    const name = `${ROLE_NAME[role] ?? role} (custom)`;
    await db.transaction(async (tx) => {
      const [b] = await tx.insert(accessBundlesTable).values({ name, description: "Made from the access the admin had set for this role in Page access.", basedOn: `std:${role}`, basedOnHash: levelsHash(builtinAreas(`std:${role}`)), createdBy: "bundles start-up" }).onConflictDoNothing().returning();
      if (!b) return;
      const rowsIn = Object.entries(areas).map(([area, level]) => ({ bundleId: b.id, area, level }));
      if (rowsIn.length) await tx.insert(accessBundleAreasTable).values(rowsIn);
      await tx.insert(accessBundleVersionsTable).values({ bundleId: b.id, version: 1, name, description: b.description, areas, savedBy: "bundles start-up" });
      await tx.insert(roleBundlesTable).values({ role, bundleId: b.id, assignedBy: "bundles start-up" });
    });
  }
}
export const ROLE_NAME: Record<string, string> = { accountant: "Accountant", supervisor: "Supervisor", staff: "Staff", head_chef: "Head chef", head_barista: "Head barista", reception: "Reception", housekeeping: "Housekeeping" };

// What a role may do in each area (the admin: everything)
export async function accessOf(role: string): Promise<Effective> {
  return effectiveFrom(role === "admin" ? ({} as State) : await loadState(), role);
}
export async function can(role: string, area: string, level: Level): Promise<boolean> {
  if (role === "admin") return true;
  const x = (await accessOf(role))[area];
  return !!x && (level === "edit" ? x.edit : x.view);
}

// Reception and housekeeping are confined to their screens (a fixed rule in authenticate): only these areas work for them
export const CONFINED: Record<string, string[]> = {
  reception: ["hotel_rooms", "hotel_desk", "housekeeping", "hotel_money", "hotel_platform", "hotel_books", "hotel_refunds", "hotel_setup", "usd_rate", "sulimha_registers"],
  housekeeping: ["housekeeping"],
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

// The decision for a request: null = allowed (or the handler decides), otherwise the refusal message
export async function decide(role: string, key: string): Promise<string | null> {
  if (role === "admin") return null;
  const spec = specOf(key);
  if (!spec) return "This action is not on the access list. Ask the admin.";
  if (spec === "fixed" || spec === "signedIn") return null;
  for (const area of spec.areas) if (await can(role, area, spec.level)) return null;
  const a = AREA.get(spec.areas[0]);
  return `Your role (${role.replace(/_/g, " ")}) cannot ${spec.level === "edit" ? "change" : "open"} ${a?.label ?? "this page"}. Ask the admin.`;
}

// ── Build 10: kitchen and drinks stock ──
// Ingredients, waste and equipment are stored "kitchen" or "drink" (purchase requests "bar"): "kitchen" is kitchen stock and
// every other value drinks stock, as the old rule had it (the head chef was kept to "kitchen", the head barista off it).
export type Dept = "kitchen" | "drinks";
export const DEPTS: Dept[] = ["kitchen", "drinks"];
export const deptOf = (d: unknown): Dept => (d === "kitchen" ? "kitchen" : "drinks");
// null: allowed; otherwise the refusal. stock: counts and stock requests; ingredients: add and edit ingredients, waste, equipment
export async function deptRefusal(role: string, family: "stock" | "ingredients", department: unknown): Promise<string | null> {
  const d = deptOf(department);
  if (await can(role, `${family}_${d}`, "edit")) return null;
  return family === "ingredients" ? `Your role cannot change ${d} ingredients, waste or equipment. Ask the admin.` : `Your role cannot count or request ${d} stock. Ask the admin.`;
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
