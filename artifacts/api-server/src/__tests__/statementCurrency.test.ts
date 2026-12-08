// R4 (owner, 2026-12-07): each amount on the guest statement says its own currency (a USD booking's nights in US$, the rest
// in Rs.); the column heading is "Amount". The rendered statements are checked by eye in the rehearsal (PNG).
import { describe, it, expect } from "vitest";
import { stmtMoney } from "../lib/hotelDocs";

describe("the guest statement's amounts", () => {
  it("a USD night shows US$, every other amount Rs., with lakh grouping and the paisa", () => {
    expect(stmtMoney("USD", 80)).toBe("US$ 80.00");
    expect(stmtMoney("NPR", 4000)).toBe("Rs. 4,000.00");
    expect(stmtMoney(null, 123456.5)).toBe("Rs. 1,23,456.50");
    expect(stmtMoney("NPR", -1500)).toMatch(/^Rs\. -1,500\.00$/);
  });
});
