// DEMO_MODE seed (owner, 2026-12-15; docs/ird/demo-setup.md). Run by scripts/demo/reset.sh right after the database is rebuilt.
// Everything goes through the demo API (DEMO_API), so numbering, VAT, the print log and the audit trail are the app's own.
// Only two things are written to the database directly, because the app has no screen for them: the first admin login (its
// password from DEMO_ADMIN_PASSWORD, never stored here) and the 12 room tables' names, after which migrations 012 and 032
// (idempotent) make them rooms exactly as they did in production. Every name and PAN is fictional ("Demo ...", PAN 9000000nn).
// Refuses to run unless the database is sulimhadesk_demo and the API says it is in demo mode.
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { createRequire } from "node:module";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// pg and bcryptjs are the API's own dependencies: load them from there (no new dependency for the scripts package)
const apiRequire = createRequire(join(ROOT, "artifacts", "api-server", "package.json"));
const pg = apiRequire("pg"), bcrypt = apiRequire("bcryptjs");
const API = process.env.DEMO_API ?? "http://localhost:3100/api";
const PASSWORD = process.env.DEMO_ADMIN_PASSWORD ?? "";
// Build 5 Part D: the demo IRD officer's password, given like DEMO_ADMIN_PASSWORD (never stored here); without it a random one
const IRD_PASSWORD = process.env.DEMO_IRD_PASSWORD ?? "";
const ROOMS = ["103", "104", "105", "106", "201", "202", "203", "301", "302", "303", "401", "402"];
const RATE: Record<string, number> = { "Heritage Twin": 5650, "Heritage Queen Deluxe": 6780, "Heritage Family Room": 7910, "Heritage Deluxe Room (king)": 7345, "Durbar Suite": 10170, "Legendary Suite": 13560 };
const say = (...a: unknown[]) => console.log(...a);
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const addDay = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

async function call(tok: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(API + path, { method, headers: { "content-type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) } as { status: number; body: any };
}
async function must(what: string, p: Promise<{ status: number; body: any }>) {
  const r = await p;
  if (r.status >= 300) throw new Error(`${what}: HTTP ${r.status} ${JSON.stringify(r.body).slice(0, 300)}`);
  return r.body;
}
const login = async (username: string, password: string) => (await must(`login ${username}`, call(null, "POST", "/auth/login", { username, password }))).token as string;

async function main() {
  if (PASSWORD.length < 8) throw new Error("Set DEMO_ADMIN_PASSWORD (at least 8 characters).");
  if (IRD_PASSWORD && IRD_PASSWORD.length < 8) throw new Error("DEMO_IRD_PASSWORD needs at least 8 characters (or leave it unset).");
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const [{ name }] = (await pool.query("SELECT current_database() AS name")).rows;
  if (name !== "sulimhadesk_demo") throw new Error(`REFUSED: DATABASE_URL is "${name}", not sulimhadesk_demo.`);
  const health = await must("health", call(null, "GET", "/healthz"));
  if (health.demo !== true) throw new Error(`REFUSED: the API at ${API} is not in DEMO_MODE.`);
  if ((await pool.query("SELECT 1 FROM users LIMIT 1")).rowCount) throw new Error("The demo database already has users: run reset.sh (it rebuilds it) instead.");

  // 1. the first admin (no screen creates the first login)
  await pool.query("INSERT INTO users (username, password_hash, role) VALUES ('demo_admin', $1, 'admin')", [bcrypt.hashSync(PASSWORD, 10)]);
  const admin = await login("demo_admin", PASSWORD);
  // helper logins for the seed only: random passwords, never printed or stored (the admin resets them to use them)
  const pw = () => randomBytes(12).toString("base64url");
  const users: Record<string, string> = {};
  for (const [username, role] of [["demo_reception", "reception"], ["demo_accountant", "accountant"]] as const) {
    users[role] = pw();
    await must(`user ${username}`, call(admin, "POST", "/auth/users", { username, password: users[role], role }));
  }
  const rec = await login("demo_reception", users.reception), acct = await login("demo_accountant", users.accountant);
  // Build 5 Part D: the read-only IRD officer login, so officers can be shown their view (no last day in the demo)
  await must("user ird_officer", call(admin, "POST", "/auth/users", { username: "ird_officer", password: IRD_PASSWORD || pw(), role: "ird" }));
  say(IRD_PASSWORD ? "ird_officer: sign in with DEMO_IRD_PASSWORD" : "ird_officer: made with a random password (the admin resets it on Users to show the IRD view)");

  // 2. the 12 rooms: café tables through the app, named, then made rooms by migrations 012 and 032 as in production
  for (const n of ROOMS) await must(`table ${n}`, call(admin, "POST", "/tables", { tableNumber: Number(n) }));
  await pool.query("UPDATE cafe_tables SET name = table_number::text WHERE name IS NULL AND table_number = ANY($1::int[])", [ROOMS.map(Number)]);
  // Build 4: migrations run as the tables' owner. With the app role (db/roles/app_role.sql) DATABASE_URL cannot run DDL, so
  // reset.sh passes the owner's URL as SEED_OWNER_URL; with the old single role both are the same.
  const owner = process.env.SEED_OWNER_URL ? new pg.Pool({ connectionString: process.env.SEED_OWNER_URL }) : pool;
  for (const f of ["012_room_stays.sql", "032_hotel_reservations.sql"]) await owner.query(readFileSync(join(ROOT, "db", "migrations", f), "utf8"));
  if (owner !== pool) await owner.end();
  await pool.end();

  // 3. Sulimha's settings (its real name, address and PAN, as in production), VAT on from today, rates (include VAT)
  const day = nepalToday(), next = addDay(day, 1);
  await must("settings", call(admin, "PATCH", "/hotel/settings", { sulimhaName: "Sulimha Durbar", sulimhaAddress: "Sulimha-16, Pimbahal, Patan, Nepal", sulimhaPan: "108826304" }));
  await must("VAT on", call(admin, "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: day, confirm: "SWITCH ON VAT" }));
  const setup = await must("setup", call(admin, "GET", "/hotel/setup"));
  for (const t of setup.types) await must(`rate ${t.name}`, call(admin, "POST", "/hotel/rates", { roomTypeId: t.id, rate: RATE[t.name] ?? 5650, includesVat: true }));
  const rooms: { id: number; name: string; roomTypeId: number }[] = setup.rooms;
  if (rooms.length !== 12) throw new Error(`expected 12 rooms, found ${rooms.length}`);
  const rateOf = (r: { roomTypeId: number }) => RATE[setup.types.find((t: any) => t.id === r.roomTypeId)?.name] ?? 5650;
  say(`demo seed on ${day}: 12 rooms, Sulimha VAT on, API ${API}`);

  // 4. eight stays, one night each, checked in (the rooms start Ready, as migration 032 sets them)
  let roomNo = 0;
  async function stay(guestName: string) {
    const room = rooms[roomNo++];
    const r = await must(`booking ${guestName}`, call(rec, "POST", "/hotel/reservations", { tableId: room.id, guestName, arrival: day, departure: next, adults: 2, rate: rateOf(room), nationality: "Nepal" }));
    await must(`check-in ${guestName}`, call(rec, "POST", `/hotel/reservations/${r.id}/check-in`, { idType: "citizenship", idNo: `DEMO-${String(roomNo).padStart(4, "0")}` }));
    return r.id as number;
  }
  const invoice = (id: number, body: object) => must(`invoice #${id}`, call(rec, "POST", `/hotel/reservations/${id}/invoice`, body));
  // pays what the folio says is due on the invoices (the folio's own figure: after credit notes and discounts)
  const pay = async (id: number, mode: string, extra: object = {}) => {
    const f = await must(`folio #${id}`, call(rec, "GET", `/hotel/reservations/${id}/folio`));
    return must(`payment #${id}`, call(rec, "POST", `/hotel/reservations/${id}/payments`, { kind: "payment", mode, amount: Number(f.due), ...extra }));
  };
  const buyer = (n: number) => ({ buyerName: `Demo Buyer ${String(n).padStart(2, "0")} (fictional)`, buyerPan: `9000000${String(n).padStart(2, "0")}`, buyerAddress: "Demo Street, Lalitpur (fictional)" });
  const issued: string[] = [];

  const s1 = await stay("Demo Guest Card");
  await must("laundry", call(rec, "POST", `/hotel/reservations/${s1}/folio-lines`, { description: "Laundry (demo)", unitAmount: 600, quantity: 1, includesVat: false }));
  const i1 = await invoice(s1, buyer(1)), e1 = await invoice(s1, { extras: true, addVat: true });
  await pay(s1, "nabil_pos");
  issued.push(i1.invoiceNo, e1.invoiceNo);

  const s2 = await stay("Demo Guest Cash");
  const i2 = await invoice(s2, buyer(2));
  await pay(s2, "cash");
  await must("print original", call(rec, "POST", `/hotel/invoices/${i2.id}/print`, {}));
  await must("reprint", call(admin, "POST", `/hotel/invoices/${i2.id}/print`, { reason: "Guest asked for a copy (demo)" }));
  issued.push(i2.invoiceNo);

  const s3 = await stay("Demo Guest QR");
  const i3 = await invoice(s3, buyer(3));
  await pay(s3, "nabil_qr");
  issued.push(i3.invoiceNo);

  const s4 = await stay("Demo Guest Credit");
  const i4 = await invoice(s4, buyer(4)); // nothing paid: "Method of payment: Credit"
  issued.push(i4.invoiceNo);

  const s5 = await stay("Demo Guest Discount");
  await must("dinner", call(rec, "POST", `/hotel/reservations/${s5}/folio-lines`, { description: "Dinner for two (demo)", unitAmount: 3000, quantity: 1, includesVat: false }));
  await must("discount", call(admin, "POST", `/hotel/reservations/${s5}/folio-lines`, { kind: "discount", description: "Discount 10% on dinner (demo)", unitAmount: 300, quantity: 1, reason: "Regular guest (demo)" }));
  const i5 = await invoice(s5, buyer(5)), e5 = await invoice(s5, { extras: true, addVat: true });
  await pay(s5, "hbl_pos");
  issued.push(i5.invoiceNo, e5.invoiceNo);

  // a credit note is refused on a test invoice, so the go-live date is today while the two samples are made (emptied below)
  await must("go-live on", call(admin, "PATCH", "/hotel/settings", { sulimhaGoLiveDate: day }));
  const s6 = await stay("Demo Guest Cancelled");
  const i6 = await invoice(s6, buyer(6));
  const cn1 = await must("full credit note", call(acct, "POST", `/hotel/invoices/${i6.id}/credit-notes`, { reason: "Booking cancelled after invoicing, full credit (demo)", lines: i6.lines.map((l: any) => ({ lineId: l.id, amount: Number(l.amount) })) }));
  issued.push(i6.invoiceNo);

  const s7 = await stay("Demo Guest Part Credit");
  const i7 = await invoice(s7, buyer(7));
  const night = i7.lines.find((l: any) => l.kind === "night");
  const cn2 = await must("part credit note", call(acct, "POST", `/hotel/invoices/${i7.id}/credit-notes`, { reason: "Goodwill on the night (demo)", lines: [{ lineId: night.id, amount: 565 }] }));
  await pay(s7, "cash");
  issued.push(i7.invoiceNo);
  await must("go-live empty again", call(admin, "PATCH", "/hotel/settings", { sulimhaGoLiveDate: null }));

  const s8 = await stay("Demo Guest Bank");
  const i8 = await invoice(s8, buyer(8));
  await pay(s8, "bank_transfer", { bank: "nabil", reference: "DEMO-TRF-0001" });
  issued.push(i8.invoiceNo);

  // 5. ten counter sales (no booking), paid in full at the sale: cash, card and QR
  const items: [string, number][] = [["Pashmina scarf (demo)", 2500], ["Postcard set (demo)", 300], ["Handmade paper diary (demo)", 750], ["Singing bowl (demo)", 4200], ["Prayer flags (demo)", 450]];
  const modes = ["cash", "nabil_pos", "nabil_qr", "hbl_qr", "hbl_pos"];
  for (let i = 0; i < 10; i++) {
    const [description, unitPrice] = items[i % items.length], quantity = 1 + (i % 2);
    const total = Math.round(unitPrice * quantity * 1.13 * 100) / 100;
    const sale = await must(`counter sale ${i + 1}`, call(rec, "POST", "/hotel/counter-sales", { ...buyer(11 + i), addVat: true, lines: [{ description, quantity, unitPrice }], payments: [{ mode: modes[i % modes.length], amount: total }] }));
    issued.push(sale.invoiceNo ?? sale.invoice?.invoiceNo);
  }
  say(`${issued.length} tax invoices: ${issued[0]} to ${issued[issued.length - 1]}; credit notes ${cn1.noteNo} (full, on ${i6.invoiceNo}) and ${cn2.noteNo} (part, on ${i7.invoiceNo}); one reprint of ${i2.invoiceNo}`);
  if (issued.length !== 20) throw new Error(`expected 20 invoices, made ${issued.length}`);

  // 6. Build 17 (migration 070): Sulimha's VAT books. Two paper tax invoices (the go-live date stays empty, so the app's
  // invoices above are tests), and its purchases: a VAT bill, a PAN bill, an import, a debit note on the VAT bill and a voided
  // bill. Every one is dated today, after the VAT registration and before the ledger start (VAT books only, nothing posts).
  for (const [paperNo, buyerName, taxable] of [["P-0001", "Demo Paper Buyer 1", 10000], ["P-0002", "Demo Paper Buyer 2", 4500]] as const)
    await must(`paper invoice ${paperNo}`, call(acct, "POST", "/hotel/books/paper-invoices", { kind: "invoice", paperNo, invoiceDate: day, buyerName, taxable, nonTaxable: 0, vat: taxable * 0.13, paymentMethod: paperNo === "P-0001" ? "nabil_pos" : "cash" }));
  const bill = (what: string, body: object) => must(what, call(acct, "POST", "/hotel/books/purchases", { kind: "bill", origin: "local", billDate: day, ...body }));
  const vatBill = await bill("VAT bill", { supplierName: "Demo Supplier VAT", supplierPan: "600000001", billNo: "DS-101", lines: [
    { description: "Bed linen (demo)", quantity: 20, unit: "nos", kind: "goods", amount: 30000, vat: 3900 }, { description: "Laundry service (demo)", kind: "services", amount: 5000, vat: 650 }] });
  await bill("PAN bill", { supplierName: "Demo Supplier PAN", supplierPan: "600000002", billNo: "SP-7", lines: [{ description: "Flowers (demo)", kind: "non_claimable", amount: 1500, vat: 0 }] });
  await bill("import bill", { origin: "import", supplierName: "Demo Importer", billNo: "IMP-1", customsNoticeNo: "DEMO-CN-0001", lines: [{ description: "Coffee machine (demo)", quantity: 1, unit: "nos", kind: "capital", amount: 80000, vat: 10400 }] });
  await must("debit note", call(acct, "POST", "/hotel/books/purchases", { kind: "debit_note", againstId: vatBill.id, billNo: "DN-1", billDate: day, lines: [{ description: "Bed linen returned (demo)", quantity: 2, unit: "nos", kind: "goods", amount: 3000, vat: 390 }] }));
  const wrong = await bill("bill to void", { supplierName: "Demo Supplier VAT", supplierPan: "600000001", billNo: "DS-102", lines: [{ description: "Entered twice (demo)", kind: "goods", amount: 1000, vat: 130 }] });
  await must("void", call(acct, "POST", `/hotel/books/purchases/${wrong.id}/void`, { reason: "Entered by mistake (demo)" }));
  say(`Sulimha: 2 paper invoices, 4 purchase bills and a debit note (bill DS-102 voided); ${vatBill.beforeLedgerStart ?? "after the ledger start"}`);
}

main().catch(e => { console.error("SEED FAILED:", e.message); process.exit(1); });
