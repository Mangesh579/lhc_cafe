// BS date audit (owner, 2026-12-06): the server runs on UTC, so a moment must become its Nepal day (UTC+5:45) before it is
// grouped by day or month. Costing months, the receivables due date and the costing context's monthly volume.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { freshDb } from "./pgliteDb";
import { ymOf, shiftMonth, monthDates, loadCostingContext } from "../lib/opcosting";
import { dueDateOf } from "../lib/receivableRules";
import { nepalDay } from "../lib/ledgerData";

describe("costing months are Nepal months", () => {
  it("00:10 on 1 Dec Nepal time (18:25 UTC on 30 Nov) is December", () => {
    expect(ymOf(new Date("2026-11-30T18:25:00Z"))).toBe("2026-12");
    expect(ymOf("2026-11-30T18:25:00.000Z")).toBe("2026-12");
    expect(ymOf(new Date("2026-11-30T18:05:00Z"))).toBe("2026-11"); // 23:50 on 30 Nov Nepal time
  });
  it("shiftMonth crosses years", () => {
    expect(shiftMonth("2027-01", -1)).toBe("2026-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
    expect(shiftMonth("2026-03", -3)).toBe("2025-12");
  });
  it("a month runs from Nepal midnight on the 1st to 23:59:59.999 Nepal time on its last day", () => {
    const d = monthDates("2026-12");
    expect(d.from.toISOString()).toBe("2026-11-30T18:15:00.000Z");
    expect(d.to.toISOString()).toBe("2026-12-31T18:14:59.999Z");
    expect([d.fromStr, d.toStr]).toEqual(["2026-12-01", "2026-12-31"]);
    expect(monthDates("2027-02").toStr).toBe("2027-02-28");
  });
});

describe("the receivables due date: the invoice's Nepal day plus the credit days", () => {
  it("a credit bill at 00:10 Nepal time is dated that Nepal day, due 15 days later", () => {
    const day = nepalDay(new Date("2026-12-15T18:25:00Z")); // 00:10 on 16 Dec Nepal time
    expect(day).toBe("2026-12-16");
    expect(dueDateOf(day, 15)).toBe("2026-12-31");
    expect(dueDateOf(day, null)).toBe("2026-12-31"); // the default, 15 days
  });
});

describe("the costing context counts dishes in their Nepal month (SQL)", () => {
  let ctx: Awaited<ReturnType<typeof freshDb>>;
  beforeAll(async () => {
    ctx = await freshDb();
    holder.db = ctx.db;
    await ctx.client.exec(`
      INSERT INTO menu_items (id, name, price) VALUES (1, 'Latte', 300);
      INSERT INTO orders (id, total_amount, payment_status, order_status, created_at) VALUES
        (1, 300, 'paid', 'completed', '2026-11-30T18:25:00Z'),
        (2, 300, 'paid', 'completed', '2026-11-30T18:05:00Z');
      INSERT INTO order_items (order_id, menu_item_id, quantity, unit_price, subtotal) VALUES (1, 1, 1, 300, 300), (2, 1, 1, 300, 300);
    `);
  }, 120000);
  afterAll(async () => { await ctx?.client.close(); });
  it("00:10 on 1 Dec Nepal time is December's dish, 23:50 on 30 Nov is November's", async () => {
    const c = await loadCostingContext();
    expect(c.volume.get("2026-12")?.dishes).toBe(1);
    expect(c.volume.get("2026-11")?.dishes).toBe(1);
  });
});
