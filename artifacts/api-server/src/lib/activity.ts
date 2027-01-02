// Build 12 (owner's brief 2026-12-20, migration 063): the activity log. A route that changes something calls logActivity()
// with its own plain sentence ("Added ingredient Full-cream milk"); the line is written when the response has gone out and
// only if it succeeded, so it is always after the action's transaction committed and it can never stop or roll it back.
// Like audit(), a failed write is logged and counted (GET /healthz shows the count), never thrown.
// Also written here, from the route table: a refused attempt on a route that changes something (403; repeats of the same
// person, page and action within a minute make one line with a count), and "Opened <page>" once per person, page and
// Nepal day for pages with costs or payroll. Plain views write nothing.
import type { Response } from "express";
import { db, activityLogTable } from "@workspace/db";
import { logger } from "./logger";
import { specOf, AREA, ACTIONS } from "./access";
export { NO_LOG } from "./activityRoutes";
import { nepalDay } from "./ledgerData";
import { bsLabel } from "./fiscal";

export type ActivityEntry = { page?: string | null; action?: string; what: string; refType?: string | null; refId?: string | number | null };
type Req = { user?: { id: number; username: string; role: string }; method: string; route?: { path?: string }; ip?: string; activity?: ActivityEntry };

export const activityStats = { failed: 0, written: 0 };

// Called by the route; nothing is written until the response has succeeded. One line per request: a later call replaces
// an earlier one (a route that does several things says so in one sentence). Never throws.
export function logActivity(req: unknown, e: ActivityEntry): void {
  (req as Req).activity = e;
}

const keyOf = (r: Req) => (r.route?.path ? `${r.method === "HEAD" ? "GET" : r.method} ${r.route.path}` : "");
const areaOf = (key: string) => { const s = specOf(key); return typeof s === "object" ? s : null; };
// The page's short name in a sentence and on the Activity screen (the grid's labels say what the area covers)
export const PAGE_NAME: Record<string, string> = {
  owner: "Owner page", dashboard: "Dashboard", pos: "POS", order_log: "Order Log", cash_drawer: "Cash Drawer",
  hotel_rooms: "Hotel rooms", hotel_desk: "Hotel bookings", housekeeping: "Housekeeping", hotel_money: "Hotel bills and payments",
  hotel_platform: "Hotel platform money", hotel_books: "Hotel accounts", hotel_refunds: "Hotel refunds", hotel_setup: "Hotel settings",
  usd_rate: "USD rate", sulimha_registers: "Sulimha registers", menu: "Menu", stock_kitchen: "Kitchen stock", stock_drinks: "Drinks stock",
  ingredients_kitchen: "Kitchen ingredients", ingredients_drinks: "Drinks ingredients", tables: "Tables", suppliers: "Suppliers",
  purchases: "Purchase bills", loyalty: "Loyalty", events: "Events rewards", customer_phones: "Customer phone numbers",
  customer_records: "Customer records", school: "School", school_setup: "School courses", school_reports: "School fee reports",
  staff: "Staff", shifts: "Staff list", payroll: "Payroll", expenses: "Expenses", ledgers: "Ledgers", receivables: "Receivables",
  credit_control: "Credit control", settlements: "Settlements", accounts: "Accounting", reports: "Reports", taxes: "VAT and TDS payments",
  users: "Users", backups: "Backups", tickets: "Help requests", accountant_questions: "Accountant questions", reprints: "Reprint requests",
};
export const pageName = (page: string | null | undefined) => (page ? PAGE_NAME[page] ?? AREA.get(page)?.label ?? page : "the app");
const label = pageName;
const TRIED: Record<string, string> = { view: "open", add: "add to", change: "change", delete: "delete from", approve: "approve on", export: "export from", print: "print from", see_costs: "see costs on" };
const clean = (v: string) => v.replace(/\s+/g, " ").trim().slice(0, 300);

async function write(r: Req, row: { page: string | null; action: string; outcome: "done" | "refused"; what: string; refType?: string | null; refId?: string | number | null; count?: number; at?: Date }) {
  try {
    const what = clean(row.what);
    if (!what) throw new Error("empty sentence");
    await db.insert(activityLogTable).values({
      at: row.at ?? new Date(), userId: r.user?.id ?? null, username: r.user?.username ?? null, role: r.user?.role ?? null,
      page: row.page, action: row.action, outcome: row.outcome, what, refType: row.refType ?? null,
      refId: row.refId == null ? null : String(row.refId), count: row.count ?? 1, ip: r.ip ?? null,
    });
    activityStats.written++;
  } catch (err) {
    activityStats.failed++;
    logger.error({ err, action: row.action, page: row.page }, "activity log write failed");
  }
}

// ── refused attempts: one line per person, page and action per minute, with the count ──
const REFUSAL_WINDOW = 60_000;
const refusals = new Map<string, { r: Req; page: string | null; action: string; at: Date; count: number; timer: ReturnType<typeof setTimeout> }>();
async function flushOne(k: string) {
  const x = refusals.get(k);
  if (!x) return;
  refusals.delete(k);
  clearTimeout(x.timer);
  const verb = TRIED[x.action] ?? `use "${ACTIONS[x.action]?.label ?? x.action}" on`;
  await write(x.r, { page: x.page, action: x.action, outcome: "refused", at: x.at, count: x.count,
    what: `Tried to ${verb} ${label(x.page)} but was not allowed${x.count > 1 ? ` (${x.count} times in a minute)` : ""}` });
}
// tests (and a clean shutdown) write the open windows at once
export async function flushRefusals() { await Promise.all([...refusals.keys()].map(flushOne)); }
function refused(r: Req, page: string | null, action: string) {
  const k = `${r.user!.id}|${page}|${action}`;
  const x = refusals.get(k);
  if (x) { x.count++; return; }
  const timer = setTimeout(() => { void flushOne(k); }, REFUSAL_WINDOW);
  timer.unref?.();
  refusals.set(k, { r: { user: r.user, method: r.method, ip: r.ip }, page, action, at: new Date(), count: 1, timer });
}

// Build 12 (owner, 2026-12-20): a reception or housekeeping login turned away by its page limit (authenticate, before the
// grid) is logged as a refusal too, views included, with the same cap. The person comes from the database row authenticate
// already read; the route's page and action when the route has them, else "the app".
export function turnedAway(req: unknown, user: { id: number; username: string; role: string }) {
  const r = req as Req, spec = areaOf(keyOf(r));
  refused({ user, method: r.method, ip: r.ip }, spec?.areas[0] ?? null, spec?.action ?? (r.method === "GET" ? "view" : r.method === "DELETE" ? "delete" : "change"));
}

// ── "Opened <page>" for pages with costs or payroll, once per person, page and Nepal day ──
const opened = new Set<string>();
let openedDay = "";
const OPEN_PAGES = new Set(["payroll"]);
// reads that show costs or profit: "Opened <page>" (activityCoverage.test.ts counts these GET routes as logged)
export const OPENED_ACTIONS = new Set(["see_costs", "profit_daily"]);
function openedOnce(r: Req, page: string) {
  const day = nepalDay(new Date());
  if (day !== openedDay) { opened.clear(); openedDay = day; }
  const k = `${r.user!.id}|${page}`;
  if (opened.has(k)) return;
  opened.add(k);
  void write(r, { page, action: "view", outcome: "done", what: `Opened ${label(page)}` });
}
export const __resetActivityForTests = () => { opened.clear(); for (const x of refusals.values()) clearTimeout(x.timer); refusals.clear(); };

// authenticate calls this first, for every request it handles
export function watchActivity(req: unknown, res: Response) {
  const r = req as Req;
  res.on("finish", () => {
    if (!r.user) return; // not signed in: sign-ins and failed sign-ins are in audit_log
    const key = keyOf(r), spec = areaOf(key), status = res.statusCode;
    const changes = r.method !== "GET" || (!!spec && spec.action !== "view");
    const e = r.activity;
    if (status < 400 && e) {
      void write(r, {
        page: e.page !== undefined ? e.page : spec?.areas[0] ?? null,
        action: e.action ?? spec?.action ?? (r.method === "DELETE" ? "delete" : "change"),
        outcome: "done", what: e.what, refType: e.refType, refId: e.refId,
      });
      return;
    }
    if (status === 403 && changes && r.user.role !== "admin") {
      refused(r, spec?.areas[0] ?? null, spec?.action ?? (r.method === "DELETE" ? "delete" : "change"));
      return;
    }
    if (status < 400 && r.method === "GET" && spec) {
      const page = spec.areas.find(a => OPEN_PAGES.has(a)) ?? (OPENED_ACTIONS.has(spec.action) ? spec.areas[0] : null);
      if (page) openedOnce(r, page);
    }
  });
}

// ── helpers for the routes' sentences ──
// an ingredient's or equipment's name without the K / D department prefix
export const plain = (name: unknown) => String(name ?? "").replace(/^[KD]\s+/, "");
const n = (v: unknown, digits = 3) => { const x = Number(v); return Number.isFinite(x) ? x.toLocaleString("en-IN", { maximumFractionDigits: digits }) : String(v ?? ""); };
export const num = (v: unknown) => n(v);
export const rs = (v: unknown) => `Rs ${n(v, 2)}`;
export const qty = (v: unknown, unit?: unknown) => `${n(v)}${unit ? ` ${unit}` : ""}`;
export const signed = (v: unknown, unit?: unknown) => `${Number(v) > 0 ? "+" : ""}${qty(v, unit)}`;
// "cost per unit Rs 120 to Rs 130, unit kg to g": only the fields that changed (show formats both sides; blank = "none")
export type ChangeRow = [label: string, before: unknown, after: unknown, show?: (v: unknown) => string];
export function changes(rows: ChangeRow[]): string {
  const same = (a: unknown, b: unknown) => (a ?? "") === (b ?? "") || (a != null && b != null && a !== "" && b !== "" && !isNaN(Number(a)) && Number(a) === Number(b));
  return rows.filter(([, a, b]) => b !== undefined && !same(a, b))
    .map(([l, a, b, f = String]) => `${l} ${a == null || a === "" ? "none" : f(a)} to ${b == null || b === "" ? "none" : f(b)}`).join(", ");
}
// a Nepal day (YYYY-MM-DD) as the BS date people use: "1 Poush 2083"
export const bsDay = (day: unknown) => { try { return bsLabel(String(day).slice(0, 10)); } catch { return String(day ?? ""); } };
