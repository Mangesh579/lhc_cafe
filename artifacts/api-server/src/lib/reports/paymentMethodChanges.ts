// Migration 086: Reports > Payment method changes, by the Nepal day of the change. Read-only; the screen
// (GET /reports/payment-method-changes) and its Excel and PDF (exportDocs "payment-method-changes") use this one function.
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { bsLabel } from "../fiscal";
import { MODE_LABEL } from "../payments";

export async function paymentMethodChangesReport(from: string, to: string) {
  const NP = "Asia/Kathmandu";
  const r: any = await db.execute(sql`SELECT c.*, to_char(c.changed_at AT TIME ZONE ${NP}, 'YYYY-MM-DD') AS day, to_char(c.changed_at AT TIME ZONE ${NP}, 'HH24:MI') AS time,
      o.invoice_number, to_char(COALESCE(o.paid_at AT TIME ZONE 'UTC', o.backdated_at AT TIME ZONE 'UTC', o.created_at) AT TIME ZONE ${NP}, 'YYYY-MM-DD') AS bill_day
    FROM payment_method_changes c JOIN orders o ON o.id = c.order_id
    WHERE to_char(c.changed_at AT TIME ZONE ${NP}, 'YYYY-MM-DD') BETWEEN ${from} AND ${to} ORDER BY c.id`);
  return {
    from, to, fromBs: bsLabel(from), toBs: bsLabel(to),
    changes: (r.rows as any[]).map(c => ({
      id: Number(c.id), orderId: Number(c.order_id), day: String(c.day), dayBs: bsLabel(String(c.day)), time: String(c.time),
      bill: String(c.invoice_number ?? `Order #${c.order_id}`), billDay: String(c.bill_day), billDayBs: bsLabel(String(c.bill_day)),
      from: MODE_LABEL[c.old_method] ?? c.old_method, to: MODE_LABEL[c.new_method] ?? c.new_method, amount: Number(c.amount), taxInvoice: c.tax_invoice === true, reason: String(c.reason), by: String(c.changed_by),
    })),
  };
}
