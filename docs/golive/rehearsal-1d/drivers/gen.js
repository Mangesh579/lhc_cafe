{ let s = 12345; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; } // 1D: the same choices in both runs
// Rehearsal 1: realistic café days 2026-11-17 .. 2026-12-06 on the copy, through the real API with the API's clock set to
// each day (09:00 Nepal time). Usage: node gen.js setup | node gen.js days [from] [to]
const L = require("./lib");
const fs = require("fs");
const { call, r2 } = L;
const STATE = __dirname + `/state-${process.env.DB}.json`;
const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { ids: {}, sales: {} };
const save = () => fs.writeFileSync(STATE, JSON.stringify(st, null, 1));
const log = [];
const refusals = [];
async function ok(who, m, p, b, day) {
  const r = await call(who, m, p, b);
  if (r.s >= 400) { const x = `${day ?? ""} ${m} ${p} (${who}) -> ${r.s} ${JSON.stringify(r.b).slice(0, 300)}`; refusals.push(x); console.log("REFUSED", x); }
  return r.b;
}
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const at = (day, hhmm = "03:15") => `${day}T${hhmm}:00Z`;
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const pick = a => a[Math.floor(rnd() * a.length)];

async function setup() {
  await L.start(at("2026-11-16", "12:00")); await L.logins();
  const ids = st.ids;
  for (const c of (await call("AC", "GET", "/gl/menu-categories")).b)
    await ok("AC", "PATCH", `/gl/menu-categories/${c.id}`, { revenueKind: /cookie/i.test(c.name) ? "food" : "beverage" });
  const food = (await call("AC", "GET", "/gl/menu-categories")).b.find(c => /cookie/i.test(c.name));
  ids.breakfast = (await ok("A", "POST", "/menu-items", { name: "Continental Breakfast", price: 650, categoryId: food.id, isBreakfast: true }))?.id;
  ids.sulimha = (await ok("A", "POST", "/loyalty/customers", { name: "Sulimha Durbar", phone: "015550101", email: "accounts@sulimhadurbar.com" }))?.id;
  ids.club = (await ok("A", "POST", "/loyalty/customers", { name: "Kathmandu Coffee Club", phone: "9801000004", email: "club@example.com" }))?.id;
  ids.priya = (await ok("A", "POST", "/loyalty/customers", { name: "Priya Shrestha", phone: "9841000001", email: "priya@example.com" }))?.id;
  await ok("A", "PATCH", `/receivables/customers/${ids.sulimha}/pan`, { pan: "108826304" });
  await ok("A", "PATCH", `/receivables/customers/${ids.club}/pan`, { pan: "609876543" });
  await ok("A", "POST", `/loyalty/customers/${ids.priya}/points`, { points: 500, reason: "rehearsal: points from earlier visits" });
  await ok("A", "PATCH", "/stays-settings", { sulimhaCustomerId: ids.sulimha, breakfastPrice: 800 });
  ids.dairy = (await ok("A", "POST", "/suppliers", { name: "Himalayan Dairy Pvt Ltd", pan: "601234567", creditDays: 15 }))?.id;
  ids.roaster = (await ok("A", "POST", "/suppliers", { name: "Everest Roasters", pan: "602345678", creditDays: 30, vatRegistered: true }))?.id;
  ids.bakery = (await ok("A", "POST", "/suppliers", { name: "Patan Bakery Cafe Supplies", pan: "604567891", creditDays: 0 }))?.id;
  ids.plumber = (await ok("A", "POST", "/suppliers", { name: "Ram Plumbing Works", pan: "603456789", supplierType: "service" }))?.id;
  ids.it = (await ok("A", "POST", "/suppliers", { name: "Lalitpur Tech Services", pan: "605678912", supplierType: "service", vatRegistered: true }))?.id;
  await ok("AC", "PATCH", "/settlements/settings", { startDate: "2026-11-17" });
  save(); console.log("setup", JSON.stringify(ids), "refusals", refusals.length);
  L.stop();
}

const BEV = ["Americano", "Cappuccino ", "Latte", "Cafe Mocha ", "Iced Latte", "Milk Tea", "Lemon Tea", "Hot Chocolate ", "Flavoured Latte", "Iced Americano ", "Black tea/CUP", "Mint Lemonade ", "Virgin Mojito ", "Espresso "];
async function daySales(day, i, menu, tables) {
  const ids = st.ids, sales = st.sales[day] = [];
  const t = () => pick(tables).id;
  const lines = () => { const n = 1 + Math.floor(rnd() * 3); const out = []; for (let k = 0; k < n; k++) out.push({ menuItemId: menu[pick(BEV)], quantity: 1 + Math.floor(rnd() * 2) }); if (rnd() < 0.4) out.push({ menuItemId: menu["Cookies"], quantity: 1 + Math.floor(rnd() * 2) }); return out; };
  async function sale(kind, pay, customer, extra) {
    const o = await ok("ST", "POST", "/orders", { tableId: t(), items: lines(), loyaltyCustomerId: customer }, day);
    if (!o?.id) return;
    const total = Number(o.totalAmount);
    let body;
    if (pay === "credit") body = { paymentStatus: "paid", payments: [{ mode: "credit", amount: total }] };
    else if (pay === "nc") body = { paymentStatus: "paid", isNc: true, ncPersonName: pick(["Owner's guest Mr. Joshi", "Staff meal: Anita", "Owner's guest Ms. Rai"]), ncReason: "owner's guest" };
    else if (pay === "reward") { await ok("SUP", "PATCH", `/orders/${o.id}/discount`, { discountPercent: 100, comment: "Loyalty reward" }, day); body = { paymentStatus: "paid", finalTotal: 0, payments: [] }; }
    else if (Array.isArray(pay)) { const first = r2(Math.round(total / 2 / 10) * 10); body = { paymentStatus: "paid", payments: [{ mode: pay[0], amount: first }, { mode: pay[1], amount: r2(total - first) }] }; }
    else body = { paymentStatus: "paid", payments: [{ mode: pay, amount: total }] };
    const p = await ok("ST", "PATCH", `/orders/${o.id}/payment`, { ...body, ...(extra ?? {}) }, day);
    sales.push({ kind, id: o.id, total, payments: body.payments ?? [] });
    return o;
  }
  const n = 8 + Math.floor(rnd() * 5);
  for (let k = 0; k < n; k++) await sale("cash", "cash");
  for (let k = 0; k < 3; k++) await sale("qr", "nabil_qr");
  await sale("nabil", "card_nabil"); await sale("hbl", "card_hbl");
  if (rnd() < 0.6) await sale("hbl2", "card_hbl");
  await sale("split", ["cash", "nabil_qr"]);
  if (i % 3 === 1) await sale("sulimha_card", "card_sulimha_nabil");
  if (i % 5 === 2) await sale("sulimha_card_hbl", "card_sulimha_hbl");
  if (i % 4 === 0) await sale("credit", "credit", ids.club);
  if (i % 5 === 3) await sale("nc", "nc");
  if (i % 6 === 4) await sale("reward", "reward", ids.priya);
  if (i % 3 === 2) { // a room stay: breakfast for two to Sulimha
    const room = pick([31, 32, 34, 35]);
    const stay = await ok("REC", "POST", "/stays", { tableId: room, guestName: pick(["Emma Clarke", "Hiro Tanaka", "Lukas Meyer", "Sita Gurung", "Anna Rossi"]), phone: `98${String(10000000 + i * 37).slice(0, 8)}`, adults: 2, children: 0, breakfastIncluded: true, checkIn: addDays(day, -1), checkOut: day }, day);
    if (stay?.id) {
      const bo = await ok("ST", "POST", "/orders", { tableId: room, items: [{ menuItemId: st.ids.breakfast, quantity: 2 }] }, day);
      if (bo?.id) { await ok("ST", "PATCH", `/orders/${bo.id}/payment`, { paymentStatus: "paid", roomCharge: { stayId: stay.id, kind: "breakfast", breakfasts: 2 } }, day); sales.push({ kind: "breakfast", id: bo.id }); }
      await ok("REC", "POST", `/stays/${stay.id}/close`, {}, day);
    }
  }
}

async function days(from, to) {
  for (let d = from, i = Math.round((Date.parse(from) - Date.parse("2026-11-17")) / 864e5); d <= to; d = addDays(d, 1), i++) {
    seed = 1000 + i * 7919;
    await L.start(at(d)); await L.logins();
    const menuList = (await call("ST", "GET", "/menu-items")).b; const menu = Object.fromEntries(menuList.map(m => [m.name, m.id]));
    const tables = (await call("ST", "GET", "/tables")).b.filter(x => !/^\s*\d{3}\s*$/.test(x.name ?? "") && x.name?.trim());
    const prev = addDays(d, -1);
    const pd = (await call("SUP", "GET", `/cash/day?date=${prev}`)).b;
    const today0 = (await call("SUP", "GET", `/cash/day?date=${d}`)).b;
    if (!today0?.record) await ok("SUP", "POST", "/cash/open", { date: d, openingBalance: pd?.record?.countedClosing != null ? Number(pd.record.countedClosing) : 5000 }, d);
    // yesterday's machines settle this morning (cards less their fee; QR in full; Sulimha transfers twice a week)
    const ys = st.sales[prev] ?? [];
    const sum = mode => r2(ys.flatMap(s => s.payments ?? []).filter(p => p.mode === mode).reduce((t, p) => t + Number(p.amount), 0));
    for (const [machine, mode, fee, bank, ref] of [["nabil_pos", "card_nabil", 0.0275, "nabil", "NBL"], ["hbl_pos", "card_hbl", 0.03, "hbl", "HBL"], ["qr", "nabil_qr", 0, "nabil", "QR"]]) {
      const g = sum(mode); if (g > 0) await ok("AC", "POST", "/settlements", { machine, day: prev, received: r2(g * (1 - fee)), settledOn: d, reference: `${ref}-${prev.replace(/-/g, "")}`, expectedGross: g, bankAccount: bank }, d);
    }
    if (i % 4 === 0) for (let k = 1; k <= 4; k++) { // Sulimha transfers the café's card money for the last 4 days
      const day2 = addDays(d, -k), s2 = st.sales[day2] ?? [];
      for (const [machine, mode, fee, bank] of [["sulimha_nabil_pos", "card_sulimha_nabil", 0.0275, "nabil"], ["sulimha_hbl_pos", "card_sulimha_hbl", 0.03, "hbl"]]) {
        const g = r2(s2.flatMap(s => s.payments ?? []).filter(p => p.mode === mode).reduce((t, p) => t + Number(p.amount), 0));
        if (g > 0) await ok("AC", "POST", "/settlements", { machine, day: day2, received: r2(g * (1 - fee)), settledOn: d, reference: `SUL-TRF-${day2.replace(/-/g, "")}`, expectedGross: g, bankAccount: bank }, d);
      }
    }
    await daySales(d, i, menu, tables);
    // petty cash and stock
    if (i % 2 === 0) await ok("SUP", "POST", "/cash/payout", { date: d, category: pick(["Dishwashing and cleaning supplies", "Cooking gas (LPG)"]), amount: pick([150, 220, 380, 450, 600]), description: pick(["Phenyl and mop", "Dish soap", "Gas refill top-up", "Tissue paper"]), vendor: "Local shop, Mangal Bazar" }, d);
    if (i % 2 === 1) await ok("AC", "POST", "/purchase-bills", { supplierId: st.ids.dairy, pan: "601234567", billNumber: `HD-${2200 + i}`, billDate: d, terms: "credit", creditDays: 15, lines: [{ inventoryItemId: 26, quantity: 20000, amount: 2400 }] }, d);
    if (i % 7 === 2) await ok("AC", "POST", "/purchase-bills", { supplierId: st.ids.roaster, pan: "602345678", billNumber: `ER-${480 + i}`, billDate: d, terms: "credit", creditDays: 30, lines: [{ inventoryItemId: 1, quantity: 2000, amount: 5200 }] }, d);
    if (i % 5 === 1) await ok("AC", "POST", "/purchase-bills", { supplierId: st.ids.bakery, pan: "604567891", billNumber: `PB-${900 + i}`, billDate: d, terms: "cash", paidVia: "drawer", lines: [{ inventoryItemId: 30, quantity: 60, amount: 1800 }] }, d);
    // expenses
    if (i === 0) await ok("AC", "POST", "/expenses", { expenseDate: d, type: "indirect", category: "Rent and property maintenance", amount: 85000, paymentMethod: "bank_transfer", bankAccount: "nabil", billNumber: "RENT-MANGSIR", billType: "pan", supplierPan: "302211445" }, d);
    if (i === 2) await ok("AC", "POST", "/expenses", { expenseDate: d, type: "indirect", category: "Internet and telephone", amount: 2500, paymentMethod: "bank_transfer", bankAccount: "hbl", billNumber: "WL-1188", billType: "pan", supplierPan: "304455667" }, d);
    if (i === 6) await ok("AC", "POST", "/expenses", { expenseDate: d, type: "indirect", category: "Electricity and water", amount: 6800, paymentMethod: "bank_transfer", bankAccount: "nabil", billNumber: "NEA-55120", billType: "pan", supplierPan: "500012345" }, d);
    if (i === 9) await ok("AC", "POST", "/expenses", { expenseDate: d, type: "indirect", category: "Equipment maintenance and repairs", amount: 4000, paymentMethod: "cheque", bankAccount: "hbl", billNumber: "RPW-7", billType: "pan", supplierPan: "603456789", tdsType: "service_pan" }, d);
    // the club pays its invoices by bank, withholding TDS 1.5%
    if (i % 6 === 5) {
      const det = (await call("SUP", "GET", `/receivables/customers/${st.ids.club}`)).b;
      const open = (det?.invoices ?? []).filter(x => x.outstanding > 0);
      const due = r2(open.reduce((t, x) => t + x.outstanding, 0));
      if (due > 0) { const tds = r2(due * 0.015); await ok("AC", "POST", "/receipts", { customerId: st.ids.club, mode: "bank", bankAccount: "nabil", reference: `CLUB-TT-${i}`, amount: r2(due - tds), tdsAmount: tds, tdsReference: `eTDS-CLUB-${i}`, allocations: open.map(x => ({ orderId: x.orderId, amount: x.outstanding })) }, d); }
    }
    // the dairy is paid weekly online
    if (i % 7 === 6) {
      const bills = ((await call("AC", "GET", "/purchase-bills")).b?.bills ?? []).filter(b => b.supplierId === st.ids.dairy && Number(b.outstanding ?? b.balance ?? 0) > 0);
      const amt = r2(bills.reduce((t, b) => t + Number(b.outstanding ?? b.balance), 0));
      if (amt > 0) await ok("AC", "POST", "/supplier-payments", { supplierId: st.ids.dairy, paymentDate: d, amount: amt, paidVia: "online", reference: `NABIL-ONL-${i}`, paidFromAccount: "nabil", allocations: bills.map(b => ({ billId: b.id, amount: Number(b.outstanding ?? b.balance) })) }, d);
    }
    // a bank deposit when the drawer gets full, then the close
    const dd = (await call("SUP", "GET", `/cash/day?date=${d}`)).b;
    if (Number(dd.expected) > 18000) await ok("AC", "POST", "/cash/movements", { date: d, kind: "deposit", amount: 12000, bankAccount: "nabil", reference: `DEP-${d.replace(/-/g, "")}` }, d);
    const d2 = (await call("SUP", "GET", `/cash/day?date=${d}`)).b;
    const diff = i % 9 === 4 ? -20 : i % 11 === 7 ? 10 : 0;
    await ok("SUP", "POST", "/cash/close", { date: d, counted: r2(Number(d2.expected) + diff), note: diff ? (diff < 0 ? "Rs 20 short, counted twice" : "Rs 10 over") : undefined }, d);
    save();
    console.log(d, "sales", st.sales[d].length, "refusals so far", refusals.length);
    L.stop();
  }
}

(async () => {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === "setup") await setup();
  if (cmd === "days") await days(a ?? "2026-11-17", b ?? "2026-12-06");
  fs.appendFileSync(__dirname + "/gen-refusals.txt", refusals.join("\n") + (refusals.length ? "\n" : ""));
})().catch(e => { console.error(e); L.stop(); process.exit(1); });
