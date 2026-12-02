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
import { db, roleAreaAccessTable } from "@workspace/db";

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
  { key: "hotel_refunds", label: "Hotel: refunds and kept deposits", group: "Hotel", levels: ["edit"], view: [], edit: [S] },
  { key: "hotel_setup", label: "Hotel: settings, rates, channels, charges, blocks", group: "Hotel", levels: ["edit"], view: [], edit: [], hint: "Sulimha's VAT switch stays the admin's." },
  { key: "usd_rate", label: "Hotel: USD rate", group: "Hotel", levels: ["view", "edit"], view: [AC, S, R], edit: [AC] },
  { key: "sulimha_registers", label: "Hotel: Sulimha registers", group: "Hotel", levels: ["view"], view: [AC], edit: [] },
  { key: "menu", label: "Menu (items, recipes, categories)", group: "Stock & menu", levels: ["view", "edit"], view: [S], edit: [S] },
  { key: "inventory", label: "Inventory, waste and equipment", group: "Stock & menu", levels: ["view", "edit"], view: CAFE, edit: CAFE, hint: "Kitchen and drinks stock stay with their departments." },
  { key: "tables", label: "Tables", group: "Stock & menu", levels: ["view", "edit"], view: [S], edit: [S] },
  { key: "suppliers", label: "Suppliers and ingredient links", group: "Stock & menu", levels: ["view", "edit"], view: [AC, S, HC, HB], edit: [AC] },
  { key: "purchases", label: "Purchase bills, supplier payments, debit notes", group: "Stock & menu", levels: ["view", "edit"], view: [AC], edit: [AC] },
  { key: "loyalty", label: "Loyalty customers", group: "People & school", levels: ["view", "edit"], view: [S, ST, HC, HB], edit: [S, ST, HC, HB] },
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
  { key: "accounts", label: "Chart of Accounts, journals, posting", group: "Money", levels: ["view", "edit"], view: [AC], edit: [AC] },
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
  "Kitchen and drinks stock: each department writes its own",
  "Reception and housekeeping see only their hotel screens",
];

type Spec = { areas: string[]; level: Level } | "fixed" | "signedIn";
const v = (...areas: string[]): Spec => ({ areas, level: "view" });
const e = (...areas: string[]): Spec => ({ areas, level: "edit" });

// Every API route ("METHOD /express/path") and its rule
export const ROUTE_ACCESS: Record<string, Spec> = {
  // auth and system
  "GET /auth/me": "signedIn", "GET /healthz": "signedIn", "GET /speed/ping": "signedIn",
  "GET /auth/users": "fixed", "POST /auth/users": "fixed", "PATCH /auth/users/:id": "fixed", "DELETE /auth/users/:id": "fixed", "POST /auth/users/:id/reset-password": "fixed",
  "GET /auth/access": "fixed", "PATCH /auth/access": "fixed",
  "GET /speed/server": "fixed", "GET /system/health": "fixed", "GET /system/server-stats": "fixed",
  "GET /alerts/daily-summary": "fixed", "GET /alerts/low-stock-check": "fixed",
  // today
  "GET /owner/summary": v("owner"),
  "GET /dashboard/stats": v("dashboard"), "GET /dashboard/activity": v("dashboard"), "GET /dashboard/sales-by-day": v("dashboard"), "GET /dashboard/top-items": v("dashboard"),
  "GET /orders": v("pos", "order_log"), "GET /orders/:id": v("pos", "order_log"), "GET /orders/:id/corrections": v("pos", "order_log"), "GET /orders/:id/vat-preview": v("pos", "order_log"), "GET /orders-signal": v("pos", "order_log"),
  "POST /orders": e("pos"), "PATCH /orders/:id/customer": e("pos"), "PATCH /orders/:id/discount": e("pos"), "PATCH /orders/:id/notes": e("pos"), "PATCH /orders/:id/payment": e("pos"),
  "PATCH /orders/:id/status": e("pos"), "PATCH /orders/:id/table": e("pos"),
  "PATCH /orders/:id/cancel": "fixed", "POST /orders/:id/corrections": "fixed", "POST /orders/:id/kots/:kot/cancel": "fixed", "POST /orders/:id/print-log": "fixed", "POST /orders/:id/items/:itemId/remove": "fixed",
  "GET /order-corrections": "fixed", "GET /bill-print-logs": "fixed",
  "GET /table-requests": v("pos", "order_log"), "PATCH /table-requests/:id/resolve": e("pos"),
  "GET /tables": v("pos", "tables", "order_log"), "PATCH /tables/:id/occupy": e("pos"), "POST /tables": e("tables"), "DELETE /tables/:id": e("tables"), "PATCH /tables/:id/rename": e("tables"),
  "GET /cash/day": v("cash_drawer"), "GET /cash/history": v("cash_drawer"), "POST /cash/open": e("cash_drawer"), "POST /cash/close": e("cash_drawer"), "POST /cash/movements": e("cash_drawer"), "POST /cash/payout": e("cash_drawer"),
  "POST /cash/movements/:id/void": "fixed", "POST /cash/reopen": "fixed",
  // hotel
  "GET /stays": v("hotel_rooms", "pos"), "GET /stays/:id": v("hotel_rooms", "pos"), "GET /stays/rooms": v("hotel_rooms", "pos"),
  "GET /stays/:id/history": v("hotel_desk"), "GET /stays/guests": v("hotel_desk"),
  "POST /stays": e("hotel_desk"), "PATCH /stays/:id": e("hotel_desk"), "POST /stays/:id/close": e("hotel_desk"), "POST /stays/:id/cancel": e("hotel_desk"), "POST /stays/guests/:customerId/promote": e("hotel_desk"),
  "POST /stays/:id/bill": v("hotel_desk", "receivables"), "PATCH /stays-settings": e("hotel_setup"),
  "GET /hotel/setup": v("hotel_desk", "housekeeping", "hotel_money"), "GET /hotel/today": v("hotel_desk"), "GET /hotel/calendar": v("hotel_desk"), "GET /hotel/availability": v("hotel_desk"),
  "GET /hotel/reservations": v("hotel_desk"), "GET /hotel/reservations/:id": v("hotel_desk"),
  "POST /hotel/reservations": e("hotel_desk"), "PATCH /hotel/reservations/:id": e("hotel_desk"), "POST /hotel/reservations/:id/dates": e("hotel_desk"), "POST /hotel/reservations/:id/move": e("hotel_desk"),
  "POST /hotel/reservations/:id/check-in": e("hotel_desk"), "POST /hotel/reservations/:id/cancel": e("hotel_desk"), "POST /hotel/reservations/:id/no-show": e("hotel_desk"), "POST /hotel/reservations/:id/rate": e("hotel_desk"),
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
  "POST /hotel/folio-lines/:id/reverse": "fixed", "POST /hotel/invoices/:id/credit-notes": "fixed", "POST /hotel/payments/:id/void": "fixed",
  // stock and menu
  "GET /menu-items": v("pos", "menu", "inventory", "order_log"), "GET /menu-items/:id": v("pos", "menu", "inventory", "order_log"), "GET /menu-items/:id/recipes": v("pos", "menu", "inventory", "order_log"), "GET /menu-categories": v("pos", "menu", "inventory", "order_log"), "GET /menu-changelog": v("pos", "menu", "inventory", "order_log"), "GET /menu-gaps/no-ingredients": v("pos", "menu", "inventory", "order_log"),
  "PATCH /menu-items/:id": "fixed",
  "POST /menu-items": e("menu"), "DELETE /menu-items/:id": e("menu"), "POST /menu-items/:id/recipes": e("menu"), "PATCH /menu-items/:id/recipes/:ingredientId": e("menu"), "DELETE /menu-items/:id/recipes/:ingredientId": e("menu"),
  "POST /menu-categories": e("menu"), "PATCH /menu-categories/:id": e("menu"), "DELETE /menu-categories/:id": e("menu"),
  "GET /menu-items/:id/costing": "fixed", "POST /menu-items/:id/retire": "fixed", "POST /menu-items/:id/restore": "fixed",
  "GET /inventory": v("inventory"), "GET /inventory/components": v("inventory"), "GET /inventory/export-data": v("inventory"), "GET /inventory/logs": v("inventory"), "GET /inventory/requests": v("inventory"),
  "GET /inventory/unlinked": v("inventory"), "GET /inventory/usage-map": v("inventory"), "GET /inventory/usage-report": v("inventory"),
  "POST /inventory": e("inventory"), "PATCH /inventory/:id": e("inventory"), "POST /inventory/:id/adjust": e("inventory"), "POST /inventory/requests/:id/cancel": e("inventory"), "PUT /inventory/:id/components": e("inventory"),
  "DELETE /inventory/:id": "fixed", "POST /inventory/requests/:id/approve": "fixed", "POST /inventory/requests/:id/reject": "fixed", "POST /inventory/:id/purchase": e("purchases"),
  "GET /waste": v("inventory"), "GET /waste/monthly-report": v("inventory"), "POST /waste": e("inventory"), "DELETE /waste/:id": "fixed",
  "GET /equipment": v("inventory"), "GET /equipment/logs": v("inventory"), "POST /equipment": e("inventory"), "PATCH /equipment/:id": e("inventory"), "POST /equipment/:id/log": e("inventory"), "DELETE /equipment/:id": "fixed",
  "GET /suppliers": v("suppliers"), "GET /ingredient-suppliers": v("suppliers"), "GET /ingredient-suppliers/unmapped": v("suppliers"),
  "POST /suppliers": e("suppliers"), "PATCH /suppliers/:id": e("suppliers"), "POST /ingredient-suppliers": e("suppliers"), "DELETE /ingredient-suppliers/:id": e("suppliers"),
  "GET /suppliers/:id/ledger": v("purchases"), "GET /price-history": v("purchases"), "GET /payables/aging": v("purchases"), "GET /payables/settings": v("purchases"), "PATCH /payables/settings": e("purchases"),
  "GET /purchase-bills": v("purchases"), "GET /purchase-bills/:id": v("purchases"), "GET /purchase-bills/:id/returnable": v("purchases"), "GET /purchase-bills/check": v("purchases"), "POST /purchase-bills": e("purchases"),
  "POST /purchase-bills/:id/void": "fixed",
  "GET /supplier-payments": v("purchases"), "GET /supplier-payments/:id": v("purchases"), "POST /supplier-payments": e("purchases"), "POST /supplier-payments/:id/allocate": e("purchases"), "POST /supplier-payments/:id/void": "fixed",
  "GET /debit-notes": v("purchases"), "GET /debit-notes/:id": v("purchases"), "POST /debit-notes": e("purchases"), "POST /debit-notes/:id/allocate": e("purchases"), "POST /debit-notes/:id/void": "fixed",
  // people and school
  "GET /loyalty/customers": v("loyalty", "pos", "order_log", "receivables"), "POST /loyalty/customers": e("loyalty", "pos"), "PATCH /loyalty/customers/:id": e("loyalty", "pos"), "GET /loyalty/customers/:id/orders": v("loyalty", "pos", "order_log", "receivables"),
  "GET /loyalty/customers/:id/point-logs": v("loyalty", "pos", "order_log", "receivables"), "GET /loyalty/point-logs": v("loyalty", "pos", "order_log", "receivables"), "GET /loyalty/redemption-logs": v("loyalty", "pos", "order_log", "receivables"),
  "POST /loyalty/customers/:id/archive": e("customer_records"), "POST /loyalty/customers/:id/unarchive": e("customer_records"), "POST /loyalty/customers/:id/promote": e("customer_records"), "DELETE /loyalty/customers/:id": e("customer_records"),
  "POST /loyalty/customers/:id/points": "fixed",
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
  "POST /payroll/employees": "fixed", "POST /payroll/employees/:id/structures": "fixed", "POST /payroll/no-payroll": "fixed", "POST /payroll/payments/:id/void": "fixed",
  "POST /payroll/runs/:id/approve": "fixed", "POST /payroll/runs/:id/reopen": "fixed",
};
// the gl and reports routes: all the accountant's area, except the fixed ones below (listed by pattern to keep the map short)
const GL_FIXED = new Set(["PATCH /gl/report-settings", "POST /gl/days/:day/reopen", "POST /gl/months/:y/:m/reopen", "POST /gl/months/:y/:m/close", "POST /gl/opening/confirm", "PATCH /gl/settings"]);
const HOTEL_REPORTS = new Set(["GET /reports/hotel-sales-register", "GET /reports/hotel-payments", "GET /reports/hotel-deposits"]);

// The rule of a route (key = "METHOD " + the Express route path). Unknown routes answer undefined.
export function specOf(key: string): Spec | undefined {
  if (ROUTE_ACCESS[key]) return ROUTE_ACCESS[key];
  const [method, path] = key.split(" ");
  if (path === "/gl/vat-status") return v("pos", "order_log", "accounts");
  if (path.startsWith("/gl/")) return GL_FIXED.has(key) ? "fixed" : method === "GET" ? v("accounts") : e("accounts");
  if (HOTEL_REPORTS.has(key)) return v("sulimha_registers");
  if (path === "/reports/export/:report") return "fixed"; // each export checks its own report's area (exportArea)
  if (path.startsWith("/reports/")) return v("reports");
  return undefined;
}

// Each export's area (the export route serves every report)
export function exportArea(report: string): string {
  if (report.startsWith("hotel-")) return "sulimha_registers";
  if (["fees-due", "fees-collected", "batch-fees", "advance-course-fees"].includes(report)) return "school_reports";
  return "reports";
}

// ── the grid: rows only where the admin changed a default; cached, cleared on every change ──
type Grid = Map<string, { view: boolean; edit: boolean }>; // "role:area"
let cache: { at: number; grid: Grid } | null = null;
const TTL = 10_000;
export function clearAccessCache() { cache = null; }
async function grid(): Promise<Grid> {
  if (cache && Date.now() - cache.at < TTL) return cache.grid;
  const rows = await db.select().from(roleAreaAccessTable);
  const g: Grid = new Map(rows.map(r => [`${r.role}:${r.area}`, { view: r.canView, edit: r.canEdit }]));
  cache = { at: Date.now(), grid: g };
  return g;
}
export function defaultOf(role: string, area: AreaDef) {
  const edit = area.levels.includes("edit") && area.edit.includes(role);
  return { view: edit || (area.levels.includes("view") && area.view.includes(role)), edit };
}
// What a role may do in each area (the admin: everything)
export async function accessOf(role: string): Promise<Record<string, { view: boolean; edit: boolean }>> {
  const g = role === "admin" ? null : await grid();
  const out: Record<string, { view: boolean; edit: boolean }> = {};
  for (const a of AREAS) out[a.key] = role === "admin" ? { view: true, edit: a.levels.includes("edit") } : (g!.get(`${role}:${a.key}`) ?? defaultOf(role, a));
  return out;
}
export async function can(role: string, area: string, level: Level): Promise<boolean> {
  if (role === "admin") return true;
  const a = AREA.get(area);
  if (!a) return false;
  const g = await grid();
  const x = g.get(`${role}:${area}`) ?? defaultOf(role, a);
  return level === "edit" ? x.edit : x.view;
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
