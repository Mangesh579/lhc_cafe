// A local, prod-like copy for a person to click through (DEV_SERVER=1 only; skipped in pnpm test). PGlite + every
// migration, realistic café data seeded through the real routes, one login per role (password Test@12345), the API on
// port 3999. Run: DEV_SERVER=1 ALLOWED_ORIGINS=http://127.0.0.1:5173 npx vitest run src/__tests__/zzDevServer.test.ts
import { describe, it, vi } from "vitest";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "dev" }) }; } }));

const ON = !!process.env.DEV_SERVER;
const ROLES = ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception"];
const NAMES: Record<string, string> = { admin: "mangesh", accountant: "sunita.acct", supervisor: "bikash.sup", staff: "anita", head_chef: "ramesh.chef", head_barista: "sagar.barista", reception: "sulimha.front" };

describe.skipIf(!ON)("dev server", () => {
  it("seeds and serves until stopped", async () => {
    const { freshDb } = await import("./pgliteDb");
    const ctx = await freshDb();
    const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
    for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
    holder.db = ctx.db;
    const { usersTable, cafeTablesTable } = await import("@workspace/db");
    const { signToken, hashPassword } = await import("../lib/auth");
    const tokens: Record<string, string> = {};
    for (const role of ROLES) {
      const [u] = await ctx.db.insert(usersTable).values({ username: NAMES[role], passwordHash: hashPassword("Test@12345"), role }).returning();
      tokens[role] = signToken({ id: u.id, username: u.username, role, tokenVersion: 0 });
    }
    const { default: app } = await import("../app");
    await new Promise<void>(r => app.listen(3999, "127.0.0.1", () => r()));
    const base = "http://127.0.0.1:3999/api";
    const log: string[] = [];
    const api = async (who: string, method: string, path: string, body?: unknown) => {
      const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => null);
      if (r.status >= 400) log.push(`${method} ${path} -> ${r.status} ${JSON.stringify(j)?.slice(0, 160)}`);
      return j as any;
    };
    const today = new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);

    // menu
    const cats: Record<string, number> = {};
    for (const [name, order] of [["Coffee", 1], ["Tea & More", 2], ["Bakery", 3], ["Kitchen", 4], ["Breakfast", 5]] as const) cats[name] = (await api("admin", "POST", "/menu-categories", { name, displayOrder: order })).id;
    const glCats = await api("admin", "GET", "/gl/menu-categories");
    for (const c of glCats ?? []) await api("admin", "PATCH", `/gl/menu-categories/${c.id}`, { revenueKind: ["Coffee", "Tea & More"].includes(c.name) ? "beverage" : "food" });
    const menu: Record<string, number> = {};
    for (const [name, price, cat, extra] of [["Espresso", 180, "Coffee", {}], ["Americano", 220, "Coffee", {}], ["Cappuccino", 260, "Coffee", {}], ["Café Latte", 280, "Coffee", {}],
      ["Iced Mocha", 340, "Coffee", {}], ["Masala Chiya", 120, "Tea & More", {}], ["Fresh Lime Soda", 180, "Tea & More", {}], ["Butter Croissant", 220, "Bakery", {}],
      ["Chocolate Muffin", 200, "Bakery", {}], ["Banana Bread", 190, "Bakery", {}], ["Club Sandwich", 480, "Kitchen", {}], ["Chicken Momo", 350, "Kitchen", {}],
      ["Veg Thakali Set", 520, "Kitchen", {}], ["Continental Breakfast", 650, "Breakfast", { isBreakfast: true }], ["Seasonal Fruit Bowl", 300, "Breakfast", {}]] as const)
      menu[name] = (await api("admin", "POST", "/menu-items", { name, price, categoryId: cats[cat], ...extra })).id;
    // stock
    const inv: Record<string, number> = {};
    for (const [name, unit, department, stock, min, cost] of [["Whole Milk", "l", "drink", 6, 12, 110], ["Espresso Beans", "kg", "drink", 4.5, 2, 2400], ["Chocolate Syrup", "l", "drink", 0.8, 1, 900],
      ["All-purpose Flour", "kg", "kitchen", 18, 10, 85], ["Butter", "kg", "kitchen", 1.5, 3, 1350], ["Chicken", "kg", "kitchen", 7, 4, 620], ["Eggs", "pc", "kitchen", 90, 60, 18]] as const)
      inv[name] = (await api("admin", "POST", "/inventory", { name, unit, department, currentStock: stock, minStockLevel: min, costPerUnit: cost })).id;
    for (const [item, ing, q] of [["Café Latte", "Whole Milk", 0.22], ["Café Latte", "Espresso Beans", 0.018], ["Cappuccino", "Whole Milk", 0.18], ["Cappuccino", "Espresso Beans", 0.018],
      ["Espresso", "Espresso Beans", 0.018], ["Butter Croissant", "Butter", 0.03], ["Butter Croissant", "All-purpose Flour", 0.06], ["Chicken Momo", "Chicken", 0.15]] as const)
      await api("admin", "POST", `/menu-items/${menu[item]}/recipes`, { inventoryItemId: inv[ing], quantityRequired: q });
    // tables and rooms
    for (let t = 1; t <= 8; t++) await api("admin", "POST", "/tables", { tableNumber: t });
    for (const [n, room] of [[21, "103"], [22, "104"], [23, "201"]] as const) { await api("admin", "POST", "/tables", { tableNumber: n }); await ctx.db.update(cafeTablesTable).set({ name: room, isRoom: true } as any).where((await import("drizzle-orm")).eq(cafeTablesTable.tableNumber, n)); }
    // customers
    const cust: Record<string, number> = {};
    for (const [name, phone, email] of [["Priya Shrestha", "9841000001", "priya@example.com"], ["Rohan Maharjan", "9851000002", "rohan@example.com"], ["Asmita Gurung", "9861000003", "asmita@example.com"],
      ["Kathmandu Coffee Club", "9801000004", "club@example.com"], ["Sulimha Durbar", "015550101", "accounts@sulimha.example"]] as const)
      cust[name] = (await api("admin", "POST", "/loyalty/customers", { name, phone, email }))?.id;
    await api("admin", "PATCH", "/stays-settings", { sulimhaCustomerId: cust["Sulimha Durbar"], breakfastPrice: 800 });
    // the drawer and a day of sales
    await api("supervisor", "POST", "/cash/open", { date: today, openingBalance: 5000 });
    const tables = await api("admin", "GET", "/tables");
    const tableId = (n: number) => tables.find((t: any) => t.tableNumber === n)?.id;
    const sale = async (table: number, lines: [string, number][], pay: [string, number][] | "credit", customer?: string) => {
      const o = await api("staff", "POST", "/orders", { tableId: tableId(table), items: lines.map(([n, q]) => ({ menuItemId: menu[n], quantity: q })), loyaltyCustomerId: customer ? cust[customer] : undefined });
      if (!o?.id) return;
      const total = Number(o.totalAmount);
      await api("staff", "PATCH", `/orders/${o.id}/payment`, pay === "credit" ? { paymentStatus: "paid", payments: [{ mode: "credit", amount: total }] } : { paymentStatus: "paid", payments: pay.map(([m, a]) => ({ mode: m, amount: a === 0 ? Math.round((total - pay.reduce((t, [, x]) => t + x, 0)) * 100) / 100 : a })) });
    };
    await sale(1, [["Café Latte", 2], ["Butter Croissant", 2]], [["cash", 0]]);
    await sale(2, [["Cappuccino", 1], ["Chocolate Muffin", 1]], [["nabil_qr", 0]], "Priya Shrestha");
    await sale(3, [["Club Sandwich", 2], ["Fresh Lime Soda", 2]], [["cash", 600], ["card_nabil", 0]]);
    await sale(4, [["Chicken Momo", 3], ["Masala Chiya", 3]], "credit", "Kathmandu Coffee Club");
    await sale(5, [["Americano", 1]], [["card_hbl", 0]]);
    await sale(6, [["Veg Thakali Set", 2], ["Iced Mocha", 2]], [["cash", 0]], "Rohan Maharjan");
    await api("staff", "POST", "/orders", { tableId: tableId(7), items: [{ menuItemId: menu["Espresso"], quantity: 2 }, { menuItemId: menu["Banana Bread"], quantity: 1 }] }); // still open
    await api("supervisor", "POST", "/cash/payout", { date: today, category: "Cleaning supplies", amount: 450, description: "Phenyl and mop", vendor: "Bhatbhateni" });
    // suppliers and a bill
    const sup = await api("admin", "POST", "/suppliers", { name: "Himalayan Dairy Pvt Ltd", pan: "601234567", creditDays: 15, phone: "01-4455667", contactPerson: "Suresh" });
    if (sup?.id) await api("accountant", "POST", "/purchase-bills", { supplierId: sup.id, pan: "601234567", billNumber: "HD-2231", billDate: today, addsToStock: true, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: inv["Whole Milk"], quantity: 40, amount: 4400 }] });
    await api("accountant", "POST", "/expenses", { expenseDate: today, type: "indirect", category: "Rent", amount: 85000, paymentMethod: "bank_transfer", bankAccount: "nabil", billNumber: "R-11", supplierPan: "302211445" });
    // rooms
    const rooms = await api("reception", "GET", "/stays/rooms");
    const room = (n: string) => rooms?.rooms?.find((r: any) => r.name === n)?.id;
    await api("reception", "POST", "/stays", { idType: "citizenship", idNo: "CZ-1", tableId: room("103"), guestName: "Emma Clarke", phone: "", adults: 2, children: 0, breakfastIncluded: true, checkIn: today, checkOut: today });
    await api("reception", "POST", "/stays", { idType: "citizenship", idNo: "CZ-1", tableId: room("201"), guestName: "Tenzing Sherpa", adults: 1, children: 0, breakfastIncluded: false, checkIn: today, checkOut: today });
    // school
    const course = await api("admin", "POST", "/school/courses", { code: "BB-1", name: "Barista Basics", fee: 25000, lengthDays: 15 });
    const latte = await api("admin", "POST", "/school/courses", { code: "LA-1", name: "Latte Art Masterclass", fee: 12000, lengthDays: 5 });
    const b1 = await api("admin", "POST", "/school/batches", { courseId: course?.id, name: "Mangsir morning", startDate: today, capacity: 8, trainer: "Sagar" });
    await api("admin", "POST", "/school/batches", { courseId: latte?.id, name: "Poush weekend", startDate: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10), capacity: 6 });
    for (const n of ["Nisha Karki", "Aayush Thapa", "Srijana Rai"]) await api("head_barista", "POST", "/school/enrolments", { batchId: b1?.id, newStudent: { name: n, phone: `98${Math.floor(10000000 + Math.random() * 89999999)}` } });
    // staff and payroll
    for (const [name, dept, basic] of [["Anita Tamang", "service", 22000], ["Ramesh Bista", "kitchen", 32000], ["Sagar Lama", "school", 35000]] as const) {
      const e = await api("admin", "POST", "/payroll/employees", { name, joinDate: "2025-06-01", department: dept, pan: String(100000000 + Math.floor(Math.random() * 899999999)) });
      if (e?.id) await api("admin", "POST", `/payroll/employees/${e.id}/structures`, { effectiveFrom: "2025-06-01", basic, allowances: [{ name: "Dearness", amount: 3000, taxable: true }] });
    }

    writeFileSync(fileURLToPath(new URL("../../dev-tokens.json", import.meta.url)), JSON.stringify({ tokens, names: NAMES, password: "Test@12345", seedErrors: log }, null, 1));
    console.log(`DEV SERVER READY on ${base} · ${log.length} seed refusals`);
    await new Promise(() => {}); // serve until the process is stopped
  }, 24 * 3600 * 1000);
});
