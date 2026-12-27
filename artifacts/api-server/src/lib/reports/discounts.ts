// item-discounts (docs/design/item-discounts.md 3.7): the Discounts report for a range of Nepal days. Read-only; the same
// function feeds the screen (GET /reports/discounts) and its Excel and PDF (exportDocs "discounts").
//   discounts: every discount row given in the range (reversals included, so an undone reward can be followed), with the bill,
//     the item or "Whole bill", Rs or %, the rupees, the reason, who and when;
//   byPerson, byReason: the discounts in force on paid bills, added up;
//   items: item sales of the bills paid in the range (not complimentary, not cancelled): quantity, gross, discount and net.
//     A bill paid before item discounts (no frozen net) is estimated by its bill's one factor, and counted in `estimated`.
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { bsLabel } from "../fiscal";
import { round2 } from "../payments";

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;
const NP = "Asia/Kathmandu";
const SOURCE: Record<string, string> = { staff: "Staff", loyalty_reward: "Loyalty reward", event_reward: "Event reward", legacy: "Before item discounts" };

export async function discountsReport(from: string, to: string) {
  const list = await rows(sql`SELECT d.id, d.order_id, d.order_item_id, d.scope, d.source, d.method, d.value, d.amount, d.reason, d.reverses_id, d.created_by,
      to_char(d.created_at AT TIME ZONE ${NP}, 'YYYY-MM-DD') AS day, to_char(d.created_at AT TIME ZONE ${NP}, 'HH24:MI') AS time,
      o.invoice_number, o.tax_invoice_no, o.payment_status, m.name AS item,
      EXISTS (SELECT 1 FROM order_discounts r WHERE r.reverses_id = d.id) AS reversed
    FROM order_discounts d JOIN orders o ON o.id = d.order_id
    LEFT JOIN order_items i ON i.id = d.order_item_id LEFT JOIN menu_items m ON m.id = i.menu_item_id
    WHERE to_char(d.created_at AT TIME ZONE ${NP}, 'YYYY-MM-DD') BETWEEN ${from} AND ${to}
    ORDER BY d.created_at, d.id`);
  const discounts = list.map(r => ({
    id: Number(r.id), orderId: Number(r.order_id), day: String(r.day), dayBs: bsLabel(String(r.day)), time: String(r.time),
    bill: r.tax_invoice_no ?? r.invoice_number ?? `Order #${r.order_id}`, billState: String(r.payment_status),
    item: r.scope === "item" ? (r.item ?? "item") : "Whole bill", kind: SOURCE[r.source] ?? r.source,
    given: r.method === "percent" ? `${num(r.value)}%` : `Rs ${num(r.value).toFixed(2)}`,
    amount: r.reverses_id != null ? -num(r.amount) : num(r.amount), reason: String(r.reason), by: String(r.created_by),
    state: r.reverses_id != null ? "taken off" : r.reversed ? "taken off later" : r.payment_status === "paid" ? "on a paid bill" : r.payment_status === "pending" ? "on an open bill" : String(r.payment_status),
  }));
  const inForce = discounts.filter(d => d.state === "on a paid bill");
  const sumBy = (key: "by" | "reason") => [...inForce.reduce((m, d) => m.set(d[key], { count: (m.get(d[key])?.count ?? 0) + 1, amount: round2((m.get(d[key])?.amount ?? 0) + d.amount) }), new Map<string, { count: number; amount: number }>())]
    .map(([name, v]) => ({ name, ...v })).sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name));

  const when = sql`COALESCE(o.paid_at AT TIME ZONE 'UTC', o.backdated_at AT TIME ZONE 'UTC', o.created_at)`;
  const lines = await rows(sql`SELECT i.menu_item_id, m.name AS item, c.name AS category, i.quantity, i.subtotal, i.net_amount, o.total_amount, o.vat_amount,
      (SELECT SUM(x.subtotal) FROM order_items x WHERE x.order_id = o.id) AS bill_gross
    FROM order_items i JOIN orders o ON o.id = i.order_id LEFT JOIN menu_items m ON m.id = i.menu_item_id LEFT JOIN menu_categories c ON c.id = m.category_id
    WHERE o.payment_status = 'paid' AND NOT o.is_nc AND to_char(${when} AT TIME ZONE ${NP}, 'YYYY-MM-DD') BETWEEN ${from} AND ${to}`);
  const byItem = new Map<string, { item: string; category: string; quantity: number; gross: number; discount: number; net: number; estimated: boolean }>();
  let estimated = 0;
  for (const l of lines) {
    const gross = num(l.subtotal);
    let net: number;
    if (l.net_amount != null) net = num(l.net_amount);
    else { const bg = num(l.bill_gross); net = bg > 0 ? round2(gross * (num(l.total_amount) - num(l.vat_amount)) / bg) : gross; estimated++; }
    const k = String(l.menu_item_id);
    const e = byItem.get(k) ?? { item: l.item ?? "item", category: l.category ?? "", quantity: 0, gross: 0, discount: 0, net: 0, estimated: false };
    e.quantity += Number(l.quantity); e.gross = round2(e.gross + gross); e.net = round2(e.net + net); e.discount = round2(e.gross - e.net);
    if (l.net_amount == null) e.estimated = true;
    byItem.set(k, e);
  }
  const items = [...byItem.values()].sort((a, b) => b.gross - a.gross || a.item.localeCompare(b.item));
  const t = items.reduce((s, i) => ({ quantity: s.quantity + i.quantity, gross: round2(s.gross + i.gross), discount: round2(s.discount + i.discount), net: round2(s.net + i.net) }), { quantity: 0, gross: 0, discount: 0, net: 0 });
  return {
    from, to, fromBs: bsLabel(from), toBs: bsLabel(to),
    discounts, total: round2(inForce.reduce((s, d) => s + d.amount, 0)), byPerson: sumBy("by"), byReason: sumBy("reason"),
    items, itemTotals: t, estimatedLines: estimated,
  };
}
