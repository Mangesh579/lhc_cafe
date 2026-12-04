// The summary's "unexplained" is 0 wherever the chain is intact (owner, 2026-12-04), proved on the real Stock Log rows of the
// production copy (fixtures/stock-log-copy.json: amounts, types and times only; no names, reasons or users). For every
// ingredient and every range checked (the whole history, each month, each day with movements): no chain break in the range ⇒
// unexplained = 0. The copy's own breaks (old sales that stopped stock at 0, June to August 2026, and broken links) must show up
// as breaks, so the check is not empty.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { freshDb } from "./pgliteDb";
import { summary } from "../lib/stockLedger";

const FX = JSON.parse(readFileSync(fileURLToPath(new URL("./fixtures/stock-log-copy.json", import.meta.url)), "utf8"));
let ctx: Awaited<ReturnType<typeof freshDb>>;
const nepalDay = (iso: string) => new Date(new Date(iso).getTime() + 345 * 60000).toISOString().slice(0, 10);

beforeAll(async () => {
  ctx = await freshDb();
  holder.db = ctx.db;
  for (const i of FX.items) await ctx.client.query(`INSERT INTO inventory_items (id, name, unit, department, current_stock) VALUES ($1, $2, $3, $4, $5)`, [i.id, `Item ${i.id}`, i.unit, i.department, i.currentStock]);
  for (let k = 0; k < FX.logs.length; k += 200) {
    const part = FX.logs.slice(k, k + 200);
    const vals = part.map((_: any, j: number) => `($${j * 7 + 1}, $${j * 7 + 2}, $${j * 7 + 3}, $${j * 7 + 4}, $${j * 7 + 5}, 'copy', $${j * 7 + 6}, $${j * 7 + 7})`).join(",");
    await ctx.client.query(`INSERT INTO inventory_logs (id, inventory_item_id, change_amount, stock_before, stock_after, reason, movement_type, created_at) VALUES ${vals}`,
      part.flatMap((l: any) => [l.id, l.itemId, l.change, l.before, l.after, l.type, l.at]));
  }
}, 180000);
afterAll(async () => { await ctx?.client.close(); });

describe("unexplained is 0 wherever the chain is intact (real rows from the copy)", () => {
  it("every ingredient, the whole history, each month and each day with movements", async () => {
    const days = [...new Set(FX.logs.map((l: any) => nepalDay(l.at)))].sort() as string[];
    const months = [...new Set(days.map(d => d.slice(0, 7)))];
    const ranges: [string, string][] = [[days[0], days[days.length - 1]], ...months.map(m => [`${m}-01`, `${m}-31`] as [string, string]), ...days.map(d => [d, d] as [string, string])];
    let intact = 0, broken = 0, brokenNonZero = 0;
    const bad: string[] = [];
    for (const [from, to] of ranges) {
      for (const s of await summary(ctx.db, { from, to })) {
        if (!s.movements) { expect(s.unexplained).toBe(0); continue; }
        if (s.chainBreaks.length === 0) { intact++; if (Math.abs(s.unexplained) > 0.0005) bad.push(`${s.inventoryItemId} ${from}..${to}: ${s.unexplained}`); }
        else { broken++; if (Math.abs(s.unexplained) > 0.0005) brokenNonZero++; }
      }
    }
    expect(bad).toEqual([]);
    expect(FX.logs.length).toBe(1020);
    expect(intact).toBeGreaterThan(100);   // the check covers many real ranges (158 on the copy of 2026-12-04)
    expect(broken).toBeGreaterThan(0);     // and the copy's breaks are seen
    expect(brokenNonZero).toBeGreaterThan(0);
    console.log(`ranges checked with movements: ${intact} intact (all unexplained 0), ${broken} with a break (${brokenNonZero} of them unexplained ≠ 0)`);
  });
});
