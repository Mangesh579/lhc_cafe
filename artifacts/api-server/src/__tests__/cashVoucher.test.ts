// Build 13 A2 (owner's brief 2026-12-21, addendum 1): a purchase without a bill, the cash voucher. Gap-free CV numbers under
// concurrent requests (in the drawer's CV series, shared with petty cash payouts); the stock, expense and ledger entry (Dr stock,
// Cr 1100, balanced, no supplier balance); kept out of the purchase register, the VAT purchase book and the bill list; the
// warnings and the reason above the warning amount; the required "where or from whom"; a void puts everything back; a role
// without the action is refused; a kitchen role sends it for approval like a bill; the accountant's review; the admin's limits.
// PGlite + the real routes.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import { validateCashVoucher, cvWarnings, COST_LIMIT_WORDS, normSeller, sellerKey } from "../lib/cashVoucher";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
import { usersTable, inventoryItemsTable, suppliersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let tomato = 0, onion = 0, milk = 0, sup = 0;
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const stock = async (id: number) => Number((await q(`SELECT current_stock FROM inventory_items WHERE id = ${id}`))[0].current_stock);
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) as any };
}
const DAY = "2026-12-16";
const cv = (o: any = {}) => ({ billDate: DAY, addsToStock: true, from: "vegetable market", reason: "market", lines: [{ inventoryItemId: tomato, quantity: 4, amount: 400 }, { inventoryItemId: onion, quantity: 3, amount: 240 }], ...o });
const settle = () => new Promise(res => setTimeout(res, 60)); // activity lines are written when the response finishes
// the newest activity line of a record, waited for (on a busy real PostgreSQL 60 ms was not always enough)
async function lineOf(id: number): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const [r] = ((await ctx.client.query(`SELECT what FROM activity_log WHERE ref_id = '${id}' ORDER BY id DESC LIMIT 1`)) as any).rows;
    if (r) return r.what;
    await new Promise(res => setTimeout(res, 50));
  }
  throw new Error(`no activity line for ${id}`);
}

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-20T06:00:00Z"));
  ctx = await freshDb();
  // the checks a database built by the migrations has (the schema push has neither): 005's PAN check and 007's kind check;
  // 064 must widen both for a cash voucher, as found on the demo copy (a 500 "violates check constraint purchase_bills_kind_chk")
  await ctx.client.exec("ALTER TABLE purchase_bills ADD CONSTRAINT purchase_bills_pan_chk CHECK (supplier_pan ~ '^[0-9]{9}$')");
  for (const f of ["007_supplier_payments.sql", "013_ledger_accounts_journal.sql", "014_ledger_posting.sql", "043_purchase_bill_requests.sql", "064_count_cycle_cash_voucher.sql", "064_count_cycle_cash_voucher.sql", "065_purchase_supplier_guard.sql", "065_purchase_supplier_guard.sql"]) await ctx.client.exec(mig(f));
  expect(((await ctx.client.query("SELECT conname FROM pg_constraint WHERE conname IN ('purchase_bills_kind_chk', 'purchase_bills_pan_chk') ORDER BY 1")) as any).rows.map((r: any) => r.conname)).toEqual(["purchase_bills_kind_chk", "purchase_bills_pan_chk"]);
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["chef", "head_chef"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  [{ id: tomato }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Tomato", unit: "kg", department: "kitchen", currentStock: "2", costPerUnit: "90" }).returning();
  [{ id: onion }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Onion", unit: "kg", department: "kitchen", currentStock: "0" }).returning();
  [{ id: milk }] = await ctx.db.insert(inventoryItemsTable).values({ name: "Milk", unit: "L", department: "drink", currentStock: "5" }).returning();
  [{ id: sup }] = await ctx.db.insert(suppliersTable).values({ name: "Valley Traders", pan: "600000001", createdBy: "x" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("the rules (no database)", () => {
  const ctxOf = { today: "2026-12-20", currentFiscalYear: "2083/84", fiscalYearOf: () => "2083/84", warnAmount: 5000 };
  it("where or from whom is required (or a supplier); a reason from the list; Other needs words; no VAT; one line per ingredient", () => {
    expect(validateCashVoucher(cv({ from: "" }), ctxOf)).toEqual({ error: expect.stringMatching(/where it was bought/) });
    expect(validateCashVoucher(cv({ from: "", supplierId: 7 }), ctxOf)).toMatchObject({ supplierId: 7, from: null });
    expect(validateCashVoucher(cv({ reason: "" }), ctxOf)).toEqual({ error: "Choose why there is no bill." });
    expect(validateCashVoucher(cv({ reason: "other" }), ctxOf)).toEqual({ error: "Say in a few words why there is no bill." });
    expect(validateCashVoucher(cv({ lines: [{ inventoryItemId: 1, quantity: 1, amount: 100, vatAmount: 13 }] }), ctxOf)).toEqual({ error: "A purchase without a bill has no VAT." });
    expect(validateCashVoucher(cv({ lines: [{ inventoryItemId: 1, quantity: 1, amount: 100 }, { inventoryItemId: 1, quantity: 1, amount: 100 }] }), ctxOf)).toHaveProperty("error");
    expect(validateCashVoucher(cv({ billDate: "2026-12-21", addsToStock: true }), ctxOf)).toEqual({ error: "The day cannot be in the future." });
    expect(validateCashVoucher(cv(), ctxOf)).toMatchObject({ total: 640, lines: [{ rate: 100, vatAmount: 0, lineTotal: 400 }, { rate: 80 }] });
  });
  it("above the warning amount a reason is required; the warnings never block", () => {
    const big = cv({ lines: [{ inventoryItemId: 1, quantity: 10, amount: 6000 }] });
    expect(validateCashVoucher(big, ctxOf)).toHaveProperty("error");
    expect(validateCashVoucher({ ...big, bigReason: "a month of rice at the market" }, ctxOf)).toMatchObject({ total: 6000, bigReason: "a month of rice at the market" });
    const s = { warnAmount: 5000, costLimit: 25000 };
    expect(cvWarnings(640, s, false)).toEqual([]);
    expect(cvWarnings(6000, s, false)).toEqual(["This voucher is above Rs 5,000."]);
    expect(cvWarnings(26000, s, true)).toEqual(["This voucher is above Rs 5,000.", COST_LIMIT_WORDS, "No VAT can be claimed on this."]);
    // Build 13b H2: the same seller's vouchers of the day, added up
    const words = "Today's vouchers from Asan market";
    expect(cvWarnings(4000, s, false, { count: 1, total: 4000, words })).toEqual([]);
    expect(cvWarnings(4000, s, false, { count: 3, total: 24000, words })).toEqual([]);
    expect(cvWarnings(4000, s, false, { count: 3, total: 31000, words })).toEqual([`Today's vouchers from Asan market add up to Rs 31,000. ${COST_LIMIT_WORDS}`]);
    expect(cvWarnings(26000, s, false, { count: 2, total: 31000, words })).toEqual(["This voucher is above Rs 5,000.", COST_LIMIT_WORDS, "Today's vouchers from Asan market add up to Rs 31,000."]);
    expect(normSeller("  Asan  Market. ")).toBe("asan market");
    expect(sellerKey({ supplierId: 4, from: "anything" })).toBe("s:4");
  });
});

describe("recording a purchase without a bill", () => {
  let first = 0;
  it("adds stock like a bill, books the drawer expense, and takes the next CV number (shared with petty cash payouts)", async () => {
    expect((await api("acct", "POST", "/cash/open", { date: DAY, openingBalance: 100000 })).status).toBe(201);
    const pay = await api("acct", "POST", "/cash/payout", { date: DAY, amount: 100, category: "Dishwashing and cleaning supplies", description: "soap" });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);
    expect(pay.body.voucherNo).toBe("CV-2083/84-00001");
    const r = await api("acct", "POST", "/cash-vouchers", cv());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    first = r.body.id;
    expect(r.body).toMatchObject({ voucherNo: "CV-2083/84-00002", total: 640, warnings: [] }); // the next number of the drawer's CV series
    expect(await stock(tomato)).toBe(6);
    expect(await stock(onion)).toBe(3);
    const [b] = await q(`SELECT * FROM purchase_bills WHERE id = ${first}`);
    expect(b).toMatchObject({ kind: "cash_voucher", pj_number: r.body.voucherNo, supplier_id: null, supplier_pan: "", supplier_name: "vegetable market", terms: "cash", paid_via: "drawer",
      vat_amount: "0.00", input_vat_claimed: false, cv_from: "vegetable market", cv_bought_by: "acct", cv_reason: "market" });
    const exps = await q(`SELECT amount, paid_from_drawer, bill_number, payment_method FROM expenses WHERE purchase_bill_id = ${first} ORDER BY id`);
    expect(exps).toEqual([{ amount: "400.00", paid_from_drawer: true, bill_number: null, payment_method: "cash" }, { amount: "240.00", paid_from_drawer: true, bill_number: null, payment_method: "cash" }]);
    expect(await q(`SELECT * FROM ingredient_price_history WHERE bill_id = ${first}`)).toEqual([]); // no supplier: no supplier price history
    await settle();
    const [a] = await q(`SELECT what FROM activity_log WHERE ref_id = '${first}' ORDER BY id DESC LIMIT 1`);
    expect(a.what).toBe(`Recorded cash voucher ${r.body.voucherNo}: Tomato, Onion Rs 640 from petty cash, bought from vegetable market, no bill (market seller gives no bill)`);
  });

  it("gap-free numbers across concurrent requests", async () => {
    const before = (await q("SELECT last_number FROM voucher_sequences WHERE voucher_type = 'CV'"))[0].last_number;
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => api("acct", "POST", "/cash-vouchers", cv({ lines: [{ inventoryItemId: milk, quantity: 1, amount: 50 + i }], from: `shop ${i}` }))));
    expect(rs.map(r => r.status)).toEqual([201, 201, 201, 201, 201, 201]);
    const nos = rs.map(r => Number(r.body.voucherNo.slice(-5))).sort((x, y) => x - y);
    expect(nos).toEqual(Array.from({ length: 6 }, (_, i) => before + 1 + i));
    // a refused voucher takes no number
    expect((await api("acct", "POST", "/cash-vouchers", cv({ lines: [{ inventoryItemId: 99999, quantity: 1, amount: 5 }] }))).status).toBe(400);
    expect((await q("SELECT last_number FROM voucher_sequences WHERE voucher_type = 'CV'"))[0].last_number).toBe(before + 6);
  });

  it("posts like a bill paid from the drawer: Dr stock, Cr 1100, balanced, no supplier line", async () => {
    const r = (await api("admin", "GET", `/gl/days/${DAY}`)).body;
    const [b] = await q(`SELECT pj_number FROM purchase_bills WHERE id = ${first}`);
    const e = r.entries.find((x: any) => x.sourceType === "purchase_bill" && x.sourceRef === b.pj_number);
    expect(e.lines.map((l: any) => [l.accountCode, l.debit, l.credit])).toEqual([["1400", 640, 0], ["1100", 0, 640]]);
    expect(e.lines.every((l: any) => !l.supplierId)).toBe(true);
    expect(e.narration).toBe(`${b.pj_number}: cash voucher (no bill), bought from vegetable market`);
  });

  it("is not a tax purchase document: not in the purchase register, not in the VAT purchase book, not in the bill list", async () => {
    const { purchaseRegister } = await import("../lib/reports/irdRegisters");
    const { purchaseBook } = await import("../lib/reports/vatReturn");
    expect((await purchaseRegister("2026-12-01", "2026-12-31")).lines).toEqual([]);
    expect(await purchaseBook("2026-12-01", "2026-12-31")).toEqual([]);
    expect((await api("acct", "GET", "/purchase-bills")).body.bills).toEqual([]);
  });

  it("the warnings and the reason above the warning amount", async () => {
    expect((await api("acct", "POST", "/cash-vouchers", cv({ lines: [{ inventoryItemId: milk, quantity: 100, amount: 26000, priceConfirmed: true }] }))).status).toBe(400);
    const r = await api("acct", "POST", "/cash-vouchers", cv({ lines: [{ inventoryItemId: milk, quantity: 100, amount: 26000, priceConfirmed: true }], bigReason: "milk for the barista course week" }));
    expect(r.status).toBe(201);
    // the first voucher of the day from the same market (Rs 640) is still active: Build 13b H2 adds the sum
    expect(r.body.warnings).toEqual(["This voucher is above Rs 5,000.", COST_LIMIT_WORDS, "The vouchers of 1 Poush 2083 from vegetable market add up to Rs 26,640."]);
  });

  it("a role without the action is refused; the supplier option works; the accountant names who bought it", async () => {
    for (const who of ["staff", "sup"]) expect((await api(who, "POST", "/cash-vouchers", cv())).status).toBe(403);
    const r = await api("acct", "POST", "/cash-vouchers", cv({ from: "", supplierId: sup, boughtBy: "ram" }));
    expect(r.status).toBe(201);
    const [b] = await q(`SELECT supplier_id, supplier_name, supplier_pan, cv_bought_by FROM purchase_bills WHERE id = ${r.body.id}`);
    expect(b).toEqual({ supplier_id: sup, supplier_name: "Valley Traders", supplier_pan: "", cv_bought_by: "ram" });
    expect((await q(`SELECT count(*)::int AS n FROM ingredient_price_history WHERE bill_id = ${r.body.id}`))[0].n).toBe(2);
    expect((await api("acct", "POST", "/debit-notes", { billId: r.body.id, noteDate: DAY, lines: [] })).body.error).toMatch(/cash voucher/);
  });

  it("a void (the correction) takes the stock back out and the expenses with it", async () => {
    const t = await stock(tomato);
    expect((await api("acct", "POST", `/purchase-bills/${first}/void`, { reason: "entered twice" })).status).toBe(200);
    expect(await stock(tomato)).toBe(t - 4);
    expect((await q(`SELECT DISTINCT status FROM expenses WHERE purchase_bill_id = ${first}`)).map(r => r.status)).toEqual(["void"]);
    expect((await q(`SELECT status FROM purchase_bills WHERE id = ${first}`))[0].status).toBe("void");
  });
});

describe("the kitchen sends it for approval, like a bill", () => {
  it("waits with no number and no stock; the approver's approval takes the CV number and adds the stock", async () => {
    const before = await stock(onion);
    const r = await api("chef", "POST", "/purchase-bills/requests", { kind: "cash_voucher", ...cv({ lines: [{ inventoryItemId: onion, quantity: 2, amount: 160 }] }) });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ kind: "cash_voucher", status: "pending", supplierName: "vegetable market", total: 160 });
    expect(await stock(onion)).toBe(before);
    expect((await api("chef", "POST", "/purchase-bills/requests", { kind: "cash_voucher", ...cv({ lines: [{ inventoryItemId: milk, quantity: 1, amount: 10 }] }) })).status).toBe(403); // drinks
    const a = await api("sup", "POST", `/purchase-bills/requests/${r.body.id}/approve`, {});
    expect(a.status, JSON.stringify(a.body)).toBe(200);
    expect(a.body.bill.pjNumber).toMatch(/^CV-2083\/84-\d{5}$/);
    expect(await stock(onion)).toBe(before + 2);
    const [b] = await q(`SELECT kind, cv_bought_by, created_by FROM purchase_bills WHERE id = ${a.body.bill.id}`);
    expect(b).toEqual({ kind: "cash_voucher", cv_bought_by: "chef", created_by: "sup" });
  });
});

describe("the monthly list, the accountant's review and the admin's limits", () => {
  it("the list of the month with the totals per person; only the accountant (and the admin) tick it reviewed, logged", async () => {
    const m = await api("acct", "GET", "/cash-vouchers?year=2083&month=9");
    expect(m.status).toBe(200);
    expect(m.body.month.label).toBe("Poush 2083");
    const live = m.body.vouchers.filter((v: any) => v.status === "active");
    expect(m.body.totals.count).toBe(live.length);
    expect(m.body.totals.byPerson.map((p: any) => p.person).sort()).toEqual(["chef", "acct", "ram"].sort());
    expect(m.body.canReview).toBe(true);
    const v = live[0];
    expect((await api("sup", "POST", `/cash-vouchers/${v.id}/review`, {})).status).toBe(403);
    const r = await api("acct", "POST", `/cash-vouchers/${v.id}/review`, {});
    expect(r.status).toBe(200);
    expect(r.body.reviewedBy).toBe("acct");
    expect((await api("acct", "POST", `/cash-vouchers/${v.id}/review`, {})).status).toBe(409);
    expect((await api("acct", "POST", `/cash-vouchers/${v.id}/review`, { reviewed: false })).status).toBe(400);
    await settle();
    const [a] = await q("SELECT what FROM activity_log WHERE what LIKE 'Reviewed cash voucher%' ORDER BY id DESC LIMIT 1");
    expect(a.what).toMatch(/^Reviewed cash voucher CV-2083\/84-\d{5} \(\d+ Poush 2083, Rs [\d,.]+, bought from .+\)$/);
    const x = await api("acct", "GET", "/cash-vouchers/export?year=2083&month=9");
    expect(x.status).toBe(200);
  });
  it("the limits: the admin only, the warning amount never above the cash payment limit", async () => {
    expect((await api("acct", "PATCH", "/cash-vouchers/settings", { warnAmount: 3000, costLimit: 25000 })).status).toBe(403);
    expect((await api("admin", "PATCH", "/cash-vouchers/settings", { warnAmount: 30000, costLimit: 25000 })).status).toBe(400);
    expect((await api("admin", "PATCH", "/cash-vouchers/settings", { warnAmount: 3000, costLimit: 50000 })).body).toEqual({ warnAmount: 3000, costLimit: 50000 });
    expect((await api("acct", "POST", "/cash-vouchers", cv({ lines: [{ inventoryItemId: milk, quantity: 1, amount: 3500 }] }))).status).toBe(400); // now needs a reason
  });
});

// Build 13b (owner's brief 2026-12-21): the supplier guard in the database, splitting, the duplicate guard, the review of a void
describe("Build 13b", () => {
  const D2 = "2026-12-18";
  const cols = async (t: string, skip: string[]) => (await q(`SELECT column_name FROM information_schema.columns WHERE table_name = '${t}' AND column_name NOT IN (${skip.map(c => `'${c}'`).join(", ")}) ORDER BY ordinal_position`)).map(c => c.column_name).join(", ");
  it("H1 migration 065: the database refuses a bill or a bill request without a supplier; a cash voucher (or its request) without one is accepted", async () => {
    expect(await q("SELECT conname, convalidated FROM pg_constraint WHERE conname IN ('purchase_bills_supplier_chk', 'purchase_bill_requests_supplier_chk') ORDER BY 1"))
      .toEqual([{ conname: "purchase_bill_requests_supplier_chk", convalidated: true }, { conname: "purchase_bills_supplier_chk", convalidated: true }]);
    const [v] = await q("SELECT id FROM purchase_bills WHERE kind = 'cash_voucher' AND supplier_id IS NULL ORDER BY id LIMIT 1");
    expect(v).toBeTruthy(); // the vouchers above have no supplier: accepted
    const c = await cols("purchase_bills", ["id", "kind", "supplier_pan", "pj_number", "bill_number", "bill_number_key"]);
    await expect(ctx.client.query(`INSERT INTO purchase_bills (${c}, kind, supplier_pan, pj_number, bill_number, bill_number_key) SELECT ${c}, 'purchase', '600000009', 'PJ-T-1', 'T-1', 't-1' FROM purchase_bills WHERE id = ${v.id}`))
      .rejects.toThrow(/purchase_bills_supplier_chk/);
    await ctx.client.query(`INSERT INTO purchase_bills (${c}, kind, supplier_pan, pj_number, bill_number, bill_number_key) SELECT ${c}, 'cash_voucher', '', 'CV-T-1', 'CV-T-1', 'cv-t-1' FROM purchase_bills WHERE id = ${v.id}`);
    await q("DELETE FROM purchase_bills WHERE pj_number = 'CV-T-1'");
    const r = { body: "'{\"kind\": \"purchase\"}'::jsonb", pan: "'600000009'", key: "'t-2'" };
    const base = "supplier_id, pan, bill_number, bill_number_key, bill_date, total, department, submitted_by";
    await expect(ctx.client.query(`INSERT INTO purchase_bill_requests (body, ${base}) VALUES (${r.body}, NULL, ${r.pan}, 'T-2', ${r.key}, '${D2}', 10, 'kitchen', 'chef')`)).rejects.toThrow(/purchase_bill_requests_supplier_chk/);
    await expect(ctx.client.query(`INSERT INTO purchase_bill_requests (body, ${base}) VALUES ('{}'::jsonb, NULL, ${r.pan}, 'T-3', 't-3', '${D2}', 10, 'kitchen', 'chef')`)).rejects.toThrow(/purchase_bill_requests_supplier_chk/); // no kind at all
    expect((await q("SELECT count(*)::int AS n FROM purchase_bill_requests WHERE supplier_id IS NULL AND body->>'kind' = 'cash_voucher'"))[0].n).toBeGreaterThan(0); // the chef's voucher request above
  });

  it("H2 splitting: the same seller's vouchers of one day are added up; above the cash payment limit a warning with the sum (never a block), and the monthly list and Excel flag the day", async () => {
    expect((await api("acct", "POST", "/cash/open", { date: D2, openingBalance: 200000 })).status).toBe(201);
    const big = (from: string, amount: number, item = milk) => cv({ billDate: D2, addsToStock: true, from, bigReason: "rice for the course week", lines: [{ inventoryItemId: item, quantity: 10, amount, priceConfirmed: true }] });
    const a = await api("acct", "POST", "/cash-vouchers", big("Asan Market.", 30000));
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    // the limit in force on 3 Poush is Rs 25,000: the Rs 50,000 the admin set above applies from today (2026-12-20) on (migration 074)
    expect(a.body.warnings).toEqual(["This voucher is above Rs 3,000.", COST_LIMIT_WORDS]);
    const b = await api("acct", "POST", "/cash-vouchers", big("asan  market", 25000, tomato));
    expect(b.status).toBe(201);
    expect(b.body.warnings).toEqual(["This voucher is above Rs 3,000.", `The vouchers of 3 Poush 2083 from asan market add up to Rs 55,000. ${COST_LIMIT_WORDS}`]);
    const other = await api("acct", "POST", "/cash-vouchers", big("Bhaktapur dairy", 30000, onion));
    expect(other.body.warnings).toEqual(["This voucher is above Rs 3,000.", COST_LIMIT_WORDS]); // another seller: no sum
    // fix-small-items (owner, 2026-12-24): the approver sees the same seller's day on the request, not only its sender
    const req = await api("chef", "POST", "/purchase-bills/requests", { kind: "cash_voucher", ...cv({ billDate: D2, from: "ASAN market", lines: [{ inventoryItemId: tomato, quantity: 1, amount: 1000, priceConfirmed: true }] }) });
    expect(req.status, JSON.stringify(req.body)).toBe(201);
    const listed = (await api("sup", "GET", "/purchase-bills/requests")).body.find((x: any) => x.id === req.body.id);
    expect(listed.sameDay).toEqual({ count: 2, savedTotal: 55000, withThis: 56000, limit: 25000, over: true });
    const lone = await api("chef", "POST", "/purchase-bills/requests", { kind: "cash_voucher", ...cv({ billDate: D2, from: "Patan corner shop", lines: [{ inventoryItemId: tomato, quantity: 1, amount: 500, priceConfirmed: true }] }) });
    expect((await api("sup", "GET", "/purchase-bills/requests")).body.find((x: any) => x.id === lone.body.id).sameDay).toEqual({ count: 0, savedTotal: 0, withThis: 500, limit: 25000, over: false });
    for (const id of [req.body.id, lone.body.id]) expect((await api("chef", "POST", `/purchase-bills/requests/${id}/cancel`, { reason: "test" })).status).toBe(200); // the rest of the test counts vouchers
    const m = (await api("acct", "GET", "/cash-vouchers?year=2083&month=9")).body;
    const flag = (id: number) => m.vouchers.find((v: any) => v.id === id).sameSellerDay;
    expect([flag(a.body.id), flag(b.body.id), flag(other.body.id)]).toEqual([55000, 55000, null]);
    const ExcelJS = (await import("exceljs")).default, wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await api("acct", "GET", "/cash-vouchers/export?year=2083&month=9")).body);
    const cells: string[] = []; wb.worksheets[0].eachRow(r => cells.push(String(r.getCell(11).value ?? "")));
    expect(cells.filter(c => c === "Same seller, same day: Rs 55,000")).toHaveLength(2);
    expect(cells).toContain("Same seller, same day");
  });

  it("H3 duplicate guard: the same person, seller, lines and total within 3 minutes answers 409 and takes no number; Save anyway; two at once; after 3 minutes it saves", async () => {
    const one = cv({ billDate: D2, addsToStock: true, from: "Patan vegetable stall", lines: [{ inventoryItemId: onion, quantity: 2, amount: 120, priceConfirmed: true }] });
    const first = await api("acct", "POST", "/cash-vouchers", one);
    expect(first.status).toBe(201);
    const n = async () => (await q("SELECT last_number FROM voucher_sequences WHERE voucher_type = 'CV'"))[0].last_number;
    const before = await n();
    const again = await api("acct", "POST", "/cash-vouchers", { ...one, from: "patan  Vegetable stall" });
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ duplicate: true, voucherNo: first.body.voucherNo, message: `A voucher like this was saved a moment ago (${first.body.voucherNo}). Save another one?` });
    expect(await n()).toBe(before); // no number used
    expect((await api("admin", "POST", "/cash-vouchers", one)).status).toBe(201); // another person
    expect((await api("acct", "POST", "/cash-vouchers", { ...one, lines: [{ inventoryItemId: onion, quantity: 3, amount: 120, priceConfirmed: true }] })).status).toBe(201); // other lines
    const yes = await api("acct", "POST", "/cash-vouchers", { ...one, confirmDuplicate: true });
    expect(yes.status).toBe(201);
    expect(await lineOf(yes.body.id)).toMatch(new RegExp(`; saved after the warning that ${first.body.voucherNo.replace(/\//g, "\\/")} is like it$`));
    // two at once: one is saved, the other is told about it
    const two = cv({ billDate: D2, addsToStock: true, from: "Lagankhel shop", lines: [{ inventoryItemId: tomato, quantity: 1, amount: 77, priceConfirmed: true }] });
    const both = await Promise.all([api("acct", "POST", "/cash-vouchers", two), api("acct", "POST", "/cash-vouchers", two)]);
    expect(both.map(r => r.status).sort()).toEqual([201, 409]);
    const saved = both.find(r => r.status === 201)!, told = both.find(r => r.status === 409)!;
    expect(told.body.voucherNo).toBe(saved.body.voucherNo);
    // after 3 minutes the same voucher is a new purchase
    await q(`UPDATE purchase_bills SET created_at = now() - interval '4 minutes' WHERE id = ${saved.body.id}`);
    expect((await api("acct", "POST", "/cash-vouchers", two)).status).toBe(201);
  });

  it("H5 a voided voucher cannot be ticked reviewed", async () => {
    const r = await api("acct", "POST", "/cash-vouchers", cv({ billDate: D2, addsToStock: true, from: "Jawalakhel", lines: [{ inventoryItemId: milk, quantity: 1, amount: 33, priceConfirmed: true }] }));
    expect((await api("acct", "POST", `/purchase-bills/${r.body.id}/void`, { reason: "wrong day" })).status).toBe(200);
    expect(await api("acct", "POST", `/cash-vouchers/${r.body.id}/review`, {})).toEqual({ status: 409, body: { error: "This voucher was voided." } });
  });
});
