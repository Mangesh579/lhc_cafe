// item-discounts (docs/design/item-discounts.md): the Pay dialog's preview and the printed figures. The rule is the server's
// (artifacts/api-server/src/lib/discounts.ts applyDiscounts): item discounts first, then the bill discounts on the rest,
// shared over the lines by largest remainder. The server always works the bill out itself; this copy only shows it before
// the payment, and itemDiscounts.test.ts checks the two agree on thousands of bills.
export type Method = "amount" | "percent";
export type NewDiscount = { method: Method; value: number };
export type Line = { id: number; subtotal: number };
export type LineResult = { id: number; gross: number; itemDiscount: number; billShare: number; net: number; newItem: number };
export type Applied = { lines: LineResult[]; itemTotal: number; billTotal: number; newBill: number; discount: number; total: number };

export const DISCOUNT_REASONS = ["Regular guest", "Complaint", "Promotion", "Manager approved"];
const round2 = (n: number) => Math.round(n * 100) / 100;
const round2h = (n: number) => Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-9) / 100;
const P = (n: number) => Math.round(n * 100);
const R_ = (p: number) => p / 100;

// today's bill percent (api-server lib/payments.ts billDiscount, with no reward)
function billPct(base: number, pct: number) {
  const total = round2(base * (1 - pct / 100));
  return round2(base - total);
}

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

export function applyDiscounts(input: {
  lines: Line[]; existingItem?: Map<number, number>; existingBill?: number;
  newItems?: { orderItemId: number; d: NewDiscount }[]; newBill?: NewDiscount | null;
}): Applied | { error: string } {
  const lines = [...input.lines].sort((a, b) => a.id - b.id);
  const newBy = new Map<number, number>();
  for (const n of input.newItems ?? []) {
    const l = lines.find(x => x.id === n.orderItemId);
    if (!l) return { error: "Each item discount must be on an item of this bill." };
    const g = P(l.subtotal), before = P(input.existingItem?.get(l.id) ?? 0);
    const amt = n.d.method === "percent" ? P(round2h(l.subtotal * n.d.value / 100)) : P(n.d.value);
    if (amt <= 0) return { error: "The item discount comes to Rs 0. Enter a larger discount." };
    if (amt + before > g) return { error: `The discount on an item cannot be more than the item (Rs. ${R_(g - before).toFixed(2)} left).` };
    newBy.set(l.id, amt);
  }
  const rest = lines.map(l => P(l.subtotal) - P(input.existingItem?.get(l.id) ?? 0) - (newBy.get(l.id) ?? 0));
  const R = rest.reduce((s, r) => s + r, 0);
  const fixed = P(input.existingBill ?? 0);
  if (fixed > R) return { error: "The discounts already on this bill are more than the bill. Ask the admin." };
  let added = 0;
  if (input.newBill) {
    const base = R_(R - fixed);
    if (input.newBill.method === "percent") {
      if (input.newBill.value > 100) return { error: "The discount must be from 0 to 100%." };
      added = P(billPct(base, input.newBill.value));
    } else {
      added = P(input.newBill.value);
      if (added > R - fixed) return { error: `The bill discount cannot be more than the bill (Rs. ${base.toFixed(2)}).` };
    }
  }
  const D = fixed + added;
  const shares = largestRemainder(D, rest);
  const out = lines.map((l, i) => ({ id: l.id, gross: l.subtotal, itemDiscount: R_(P(l.subtotal) - rest[i]), billShare: R_(shares[i]), net: R_(rest[i] - shares[i]), newItem: R_(newBy.get(l.id) ?? 0) }));
  const itemTotal = lines.reduce((s, l, i) => s + P(l.subtotal) - rest[i], 0);
  return { lines: out, itemTotal: R_(itemTotal), billTotal: R_(D), newBill: R_(added), discount: R_(itemTotal + D), total: R_(R - D) };
}

// The bill's discount rows still in force (not a reversal and not reversed)
export function activeRows(rows: any[] | undefined): any[] {
  const all = rows ?? [];
  const reversed = new Set(all.filter(r => r.reversesId != null).map(r => r.reversesId));
  return all.filter(r => r.reversesId == null && !reversed.has(r.id));
}
// What is already on an open bill: item discounts per line and bill discounts (plus a discount from before item discounts)
export function existingOf(o: any): { item: Map<number, number>; bill: number } {
  const item = new Map<number, number>();
  let bill = 0, sum = 0;
  for (const r of activeRows(o?.discounts)) {
    const a = Number(r.amount); sum += a;
    if (r.scope === "item" && r.orderItemId != null) item.set(r.orderItemId, round2((item.get(r.orderItemId) ?? 0) + a));
    else bill = round2(bill + a);
  }
  const legacy = round2(Number(o?.discountAmount ?? 0) - sum);
  return { item, bill: round2(bill + Math.max(0, legacy)) };
}

// ── printing ──
const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const row = (l: string, r: string, extra = "") => `<div style="display:flex;justify-content:space-between;${extra}"><span>${l}</span><span>${r}</span></div>`;
const rs0 = (n: number) => `Rs. ${n.toFixed(Number.isInteger(round2(n)) ? 0 : 2)}`;

// A paid bill's figures, from the lines frozen at payment; a bill paid before item discounts has none (null)
export function paidFigures(o: any): { item: Map<number, number>; share: Map<number, number>; net: Map<number, number>; itemTotal: number; billTotal: number } | null {
  const items: any[] = o?.items ?? [];
  if (!items.length || items.some(i => i.netAmount == null)) return null;
  const item = new Map<number, number>(), share = new Map<number, number>(), net = new Map<number, number>();
  for (const i of items) { item.set(i.id, Number(i.itemDiscount ?? 0)); share.set(i.id, Number(i.billDiscountShare ?? 0)); net.set(i.id, Number(i.netAmount)); }
  return { item, share, net, itemTotal: round2([...item.values()].reduce((s, v) => s + v, 0)), billTotal: round2([...share.values()].reduce((s, v) => s + v, 0)) };
}

// The printed bill (owner, Q4): each line at its price, a small "Discount -Rs. X" under a line with an item discount
export function billItemsHtml(items: any[], itemDiscount: Map<number, number>): string {
  return items.map(i => {
    const d = itemDiscount.get(i.id) ?? 0;
    return `<div style="margin-bottom:3px;">${row(`${i.quantity}× ${esc(i.menuItemName)}`, rs0(Number(i.subtotal)))}${i.notes ? `<p style="margin:0 0 0 14px;font-size:11px;font-style:italic;color:#555;">↳ ${esc(i.notes)}</p>` : ""}${d > 0 ? `<p style="margin:0 0 0 14px;font-size:11px;color:#555;display:flex;justify-content:space-between;"><span>Discount</span><span>−${rs0(d)}</span></p>` : ""}</div>`;
  }).join("");
}
// The printed bill's totals above TOTAL: Subtotal, Item discounts, Bill discount (only those that are not zero)
export function billDiscountTotalsHtml(gross: number, itemTotal: number, billTotal: number, billLabel = "Bill discount"): string {
  if (itemTotal <= 0 && billTotal <= 0) return "";
  return row("Subtotal", rs0(gross)) + (itemTotal > 0 ? row("Item discounts", `−${rs0(itemTotal)}`, "color:#555;") : "") + (billTotal > 0 ? row(esc(billLabel), `−${rs0(billTotal)}`, "color:#555;") : "");
}

// A bill's discounts split into item discounts and bill discount (the Order Log and its exports): the frozen line figures
// of a paid bill, else its discount rows, else the old single discount as a bill discount
export function discountSplit(o: any): { item: number; bill: number } {
  const f = paidFigures(o);
  if (f) return { item: f.itemTotal, bill: f.billTotal };
  const ex = existingOf(o);
  return { item: round2([...ex.item.values()].reduce((s, v) => s + v, 0)), bill: ex.bill };
}
