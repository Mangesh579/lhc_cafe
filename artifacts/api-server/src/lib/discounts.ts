// item-discounts (docs/design/item-discounts.md; the accountant's answers (a), (b), Q6 and Q7 of 2026-12-27): a discount on
// one line and/or on the whole bill. Item discounts come first, then the bill discounts on the rest; the bill discounts are
// shared over the lines by their value after item discounts with largest-remainder rounding, so the lines add up to the
// bill to the paisa. The bill percent uses today's billDiscount, so a bill without item discounts comes to the same total.
import { eq, inArray } from "drizzle-orm";
import { orderDiscountsTable, orderItemsTable } from "@workspace/db";
import { billDiscount, round2 } from "./payments";
import { round2h } from "./salesVat";

export const DISCOUNT_REASONS = ["Regular guest", "Complaint", "Promotion", "Manager approved"] as const; // + "Other" with words
export type Method = "amount" | "percent";
export type NewDiscount = { method: Method; value: number; reason: string };
export type Line = { id: number; subtotal: number };
export type LineResult = { id: number; gross: number; itemDiscount: number; billShare: number; net: number; newItem: number };
export type Applied = { lines: LineResult[]; itemTotal: number; billTotal: number; newBill: number; discount: number; total: number };

const P = (n: number) => Math.round(n * 100); // rupees -> paisa (inputs are already to the paisa)
const R_ = (p: number) => p / 100;

export function cleanReason(raw: unknown): string | null {
  const s = typeof raw === "string" ? raw.trim().slice(0, 300) : "";
  return s || null;
}

// Checks one typed discount: an amount above 0, or a percent above 0 and at most 100
export function parseDiscount(raw: any, what: string): NewDiscount | { error: string } {
  const method = raw?.method === "percent" ? "percent" : raw?.method === "amount" ? "amount" : null;
  if (!method) return { error: `Choose Rs or % for the ${what}.` };
  const value = Number(raw?.value);
  if (!Number.isFinite(value) || value <= 0) return { error: `Enter the ${what} as a number above 0.` };
  if (method === "percent" && value > 100) return { error: `The ${what} must be from 0 to 100%.` };
  const reason = cleanReason(raw?.reason);
  if (!reason) return { error: `Give a reason for the ${what}.` };
  return { method, value: round2(value), reason };
}

// Shares `total` paisa over `weights` paisa by largest remainder: floors first, the paisa left go to the largest remainders,
// ties to the earlier line. BigInt so a large bill never loses precision.
export function largestRemainder(total: number, weights: number[]): number[] {
  const W = weights.reduce((s, w) => s + Math.max(0, w), 0);
  if (total <= 0 || W <= 0) return weights.map(() => 0);
  const T = BigInt(total), WB = BigInt(W);
  const parts = weights.map((w, i) => { const x = T * BigInt(Math.max(0, w)); return { i, floor: Number(x / WB), rem: x % WB }; });
  let left = total - parts.reduce((s, p) => s + p.floor, 0);
  const order = [...parts].sort((a, b) => (a.rem === b.rem ? a.i - b.i : a.rem > b.rem ? -1 : 1));
  const out = parts.map(p => p.floor);
  for (const p of order) { if (left <= 0) break; if (weights[p.i] > 0) { out[p.i]++; left--; } }
  return out;
}

// The pure rule. existingItem: item discounts already on the bill per line (rupees); existingBill: bill-level discounts
// already on it (rupees); newItems / newBill: what the payment adds.
export function applyDiscounts(input: {
  lines: Line[];
  existingItem?: Map<number, number>;
  existingBill?: number;
  newItems?: { orderItemId: number; d: NewDiscount }[];
  newBill?: NewDiscount | null;
}): Applied | { error: string } {
  const lines = [...input.lines].sort((a, b) => a.id - b.id);
  const seen = new Set<number>();
  const newBy = new Map<number, number>();
  for (const n of input.newItems ?? []) {
    const l = lines.find(x => x.id === n.orderItemId);
    if (!l) return { error: "Each item discount must be on an item of this bill." };
    if (seen.has(l.id)) return { error: "One discount per item." };
    seen.add(l.id);
    const g = P(l.subtotal), before = P(input.existingItem?.get(l.id) ?? 0);
    const amt = n.d.method === "percent" ? P(round2h(l.subtotal * n.d.value / 100)) : P(n.d.value);
    if (amt <= 0) return { error: "The item discount comes to Rs 0. Enter a larger discount." };
    if (amt + before > g) return { error: `The discount on an item cannot be more than the item (Rs. ${R_(g - before).toFixed(2)} left).` };
    newBy.set(l.id, amt);
  }
  const rest = lines.map(l => P(l.subtotal) - P(input.existingItem?.get(l.id) ?? 0) - (newBy.get(l.id) ?? 0));
  if (rest.some(r => r < 0)) return { error: "The item discounts are more than the items." };
  const R = rest.reduce((s, r) => s + r, 0);
  const fixed = P(input.existingBill ?? 0);
  if (fixed > R) return { error: "The discounts already on this bill are more than the bill. Ask the admin." };
  let added = 0;
  if (input.newBill) {
    const base = R_(R - fixed);
    if (input.newBill.method === "percent") {
      const d = billDiscount(base, input.newBill.value, 0);
      if ("error" in d) return d;
      added = P(d.discount);
    } else {
      added = P(input.newBill.value);
      if (added > R - fixed) return { error: `The bill discount cannot be more than the bill (Rs. ${base.toFixed(2)}).` };
    }
  }
  const D = fixed + added;
  const shares = largestRemainder(D, rest);
  const out: LineResult[] = lines.map((l, i) => ({
    id: l.id, gross: l.subtotal,
    itemDiscount: R_(P(l.subtotal) - rest[i]), billShare: R_(shares[i]), net: R_(rest[i] - shares[i]), newItem: R_(newBy.get(l.id) ?? 0),
  }));
  const itemTotal = lines.reduce((s, l, i) => s + P(l.subtotal) - rest[i], 0);
  const total = R - D;
  // the promise the design makes: every net >= 0 and the lines add up to the bill
  if (out.some(o => o.net < 0) || out.reduce((s, o) => s + P(o.net), 0) !== total) return { error: "The discounts do not add up. Ask the admin." };
  return { lines: out, itemTotal: R_(itemTotal), billTotal: R_(D), newBill: R_(added), discount: R_(itemTotal + D), total: R_(total) };
}

// ── The rows (insert-only) ──
type Tx = any;
export type Row = typeof orderDiscountsTable.$inferSelect;

// The rows still in force: not a reversal and not reversed
export async function activeDiscounts(ex: Tx, orderIds: number[]): Promise<Row[]> {
  if (!orderIds.length) return [];
  const rows: Row[] = await ex.select().from(orderDiscountsTable).where(inArray(orderDiscountsTable.orderId, orderIds)).orderBy(orderDiscountsTable.id);
  const reversed = new Set(rows.filter(r => r.reversesId != null).map(r => r.reversesId));
  return rows.filter(r => r.reversesId == null && !reversed.has(r.id));
}
export async function allDiscounts(ex: Tx, orderIds: number[]): Promise<Row[]> {
  if (!orderIds.length) return [];
  return ex.select().from(orderDiscountsTable).where(inArray(orderDiscountsTable.orderId, orderIds)).orderBy(orderDiscountsTable.id);
}

// Writes a reversing row for each row (same amount), e.g. a merge, a bill made complimentary, an event claim voided
export async function reverseDiscounts(ex: Tx, rows: Row[], reason: string, by: string) {
  for (const r of rows) {
    await ex.insert(orderDiscountsTable).values({ orderId: r.orderId, orderItemId: r.orderItemId, scope: r.scope, source: r.source, method: r.method,
      value: r.value, amount: r.amount, reason, reversesId: r.id, createdBy: by });
  }
}

// What the active rows add up to, per line (item rows) and for the bill
export function sumRows(rows: Row[]) {
  const item = new Map<number, number>();
  let bill = 0;
  for (const r of rows) {
    if (r.scope === "item" && r.orderItemId != null) item.set(r.orderItemId, round2((item.get(r.orderItemId) ?? 0) + Number(r.amount)));
    else bill = round2(bill + Number(r.amount));
  }
  return { item, bill, total: round2([...item.values()].reduce((s, v) => s + v, 0) + bill) };
}

// Freezes each line's item discount, bill share and net (the payment's transaction)
export async function freezeLines(ex: Tx, a: Applied) {
  for (const l of a.lines) {
    await ex.update(orderItemsTable).set({ itemDiscount: l.itemDiscount.toFixed(2), billDiscountShare: l.billShare.toFixed(2), netAmount: l.net.toFixed(2) })
      .where(eq(orderItemsTable.id, l.id));
  }
}
