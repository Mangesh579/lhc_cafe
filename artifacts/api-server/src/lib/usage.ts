// Build 20 (owner's brief 2026-12-22): what uses a record, in plain words, so a delete that would break history is refused
// with a 409 that says why ("Apple is used in 3 recipes, 14 purchases and 2 counts, so it can't be deleted. Hide it instead.").
// The list is in code, not read from pg_constraint: production was built by the migrations and has their foreign keys, while a
// database built by drizzle push (the demo, the tests) has almost none, so the database cannot be relied on to refuse.
import { sql, type SQL } from "drizzle-orm";

type Ex = { execute: (q: SQL) => Promise<any> };
export type Use = { n: number; one: string; many: string };

const count = async (ex: Ex, q: SQL) => { const r: any = await ex.execute(q); return Number((r.rows ?? r)[0]?.n ?? 0); };

// "3 recipes, 14 purchases and 2 counts"
export function usageWords(uses: Use[]): string {
  const parts = uses.filter(u => u.n > 0).map(u => `${u.n} ${u.n === 1 ? u.one : u.many}`);
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

// Everything that keeps an ingredient's history. Not counted (removed with the ingredient): its supplier links and the
// "Initial stock" line written when it was added with no stock.
export async function ingredientUsage(ex: Ex, id: number): Promise<Use[]> {
  return [
    { n: await count(ex, sql`SELECT count(*) AS n FROM recipes WHERE inventory_item_id = ${id}`), one: "recipe", many: "recipes" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM ingredient_components WHERE parent_item_id = ${id} OR child_item_id = ${id}`), one: "made-in-house recipe", many: "made-in-house recipes" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM purchase_bill_items WHERE inventory_item_id = ${id}`), one: "purchase", many: "purchases" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM purchase_bill_requests r WHERE r.status = 'pending'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(COALESCE(r.body -> 'lines', '[]'::jsonb)) l WHERE l ->> 'inventoryItemId' = ${String(id)})`), one: "purchase waiting for approval", many: "purchases waiting for approval" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM debit_note_items WHERE inventory_item_id = ${id}`), one: "return", many: "returns" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM stock_counts WHERE inventory_item_id = ${id}`), one: "count", many: "counts" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM waste_logs WHERE inventory_item_id = ${id}`), one: "waste entry", many: "waste entries" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM expenses WHERE inventory_item_id = ${id}`), one: "expense", many: "expenses" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM inventory_adjustment_requests WHERE inventory_item_id = ${id}`), one: "stock change request", many: "stock change requests" },
    { n: await count(ex, sql`SELECT count(*) AS n FROM inventory_logs WHERE inventory_item_id = ${id} AND NOT (movement_type = 'opening' AND change_amount = 0)`), one: "stock movement", many: "stock movements" },
  ];
}

// Postgres 23503 (foreign key) in plain words, for the global error handler: a delete that something still points at, or a
// save that points at something gone. The table names become words ("purchase_bill_items" -> "purchase bill items").
const words = (t: string) => t.replace(/_/g, " ");
export function foreignKeyMessage(err: any): string {
  const msg = String(err?.message ?? err?.cause?.message ?? "");
  const del = /on table "([^"]+)" violates foreign key constraint "[^"]+" on table "([^"]+)"/.exec(msg);
  if (/^update or delete/.test(msg) && del) return `This can't be deleted or changed: ${words(del[2])} still use it. Keep it (or hide or deactivate it where the page offers that).`;
  return "Something this refers to no longer exists. Reload the page and try again.";
}
