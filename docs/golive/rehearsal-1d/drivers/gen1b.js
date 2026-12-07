{ let s = 12345; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; } // 1D: the same choices in both runs
// Rehearsal 1B on a fresh copy (reh1b = the 20 generated café days of rehearsal 1, before any opening), the main-1b build:
// payroll for Mangsir, school fees, VAT switched on, emails captured, two users at once. The API's clock is set per step.
// Usage: node gen1b.js A | B | C | D | E | F
const L = require("./lib"); const fs = require("fs"); const { call, r2 } = L;
const STATE = __dirname + `/state1b-${process.env.DB}.json`, LOG = __dirname + `/out-1b-${process.env.DB}.log`;
const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { ids: {} };
const g = JSON.parse(fs.readFileSync(__dirname + `/state-${process.env.DB}.json`, "utf8")).ids; // rehearsal 1's ids: club, priya, sulimha, suppliers, breakfast
const save = () => fs.writeFileSync(STATE, JSON.stringify(st, null, 1));
const say = (...a) => { const s = a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" "); fs.appendFileSync(LOG, s + "\n"); console.log(s.slice(0, 900)); };
async function ok(who, m, p, b, what = "") { const r = await call(who, m, p, b); say(r.s < 400 ? "ok  " : "FAIL", r.s, what || `${m} ${p}`, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : ""); return r.b; }
async function must(who, m, p, b, code, what) { const r = await call(who, m, p, b); say(r.s === code ? "ok  " : "FAIL", r.s, `${what} (expect ${code})`, r.s !== code || r.s >= 400 ? JSON.stringify(r.b).slice(0, 260) : ""); return r.b; }
const at = (d, hh = "04:00") => `${d}T${hh}:00Z`;
async function clock(d, hh) { L.stop(); await L.start(at(d, hh)); await L.logins(); }
async function postThrough(to, note = "rehearsal 1B") {
  const days = (await call("AC", "GET", "/gl/days")).b.days.filter(x => x.status === "not posted" && x.day <= to).map(x => x.day).sort();
  for (const d of days) {
    const rv = (await call("AC", "GET", `/gl/days/${d}`)).b;
    const r = await call("AC", "POST", `/gl/days/${d}/post`, { note });
    const fix = (rv.problems ?? []).filter(p => p.level === "fix").map(p => p.message);
    const recon = (rv.reconciliation ?? []).filter(c => !c.ok && !c.info).map(c => `${c.check}: ${c.ledger} vs ${c.operational}`);
    say(r.s === 201 ? "ok  " : "FAIL", r.s, `post ${d}`, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : "", fix.length ? "FIX " + fix.join(" | ") : "", recon.length ? "RECON " + recon.join(" | ") : "");
    if (r.s >= 400) return false;
  }
  return true;
}
async function drawerOpen(d) { const p = (await call("SUP", "GET", `/cash/day?date=${d}`)).b; if (!p.record) await ok("SUP", "POST", "/cash/open", { date: d, openingBalance: p.suggestedOpening ?? 0 }, `open drawer ${d} (${p.suggestedOpening})`); }
async function drawerClose(d, short = 0) { const p = (await call("SUP", "GET", `/cash/day?date=${d}`)).b; await ok("SUP", "POST", "/cash/close", { date: d, counted: r2(Number(p.expected) - short) }, `close drawer ${d} counted ${r2(Number(p.expected) - short)}`); }
async function sale(items, payments, extra = {}, customer) {
  const tables = (await call("ST", "GET", "/tables")).b.filter(x => ["ABC", "Testing", "3"].includes((x.name ?? "").trim()));
  const o = (await call("ST", "POST", "/orders", { tableId: tables[Math.floor(Math.random() * tables.length)].id, items, loyaltyCustomerId: customer })).b;
  const vat = (await call("ST", "GET", `/orders/${o.id}/vat-preview`)).b;
  const base = Number(o.totalAmount), total = vat?.active ? r2(base + r2(base * Number(vat.rate) / 100)) : base; // the preview gives the rate only
  const pays = typeof payments === "function" ? payments(total) : payments;
  const p = await call("ST", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: pays, ...extra });
  say(p.s === 200 ? "ok  " : "FAIL", p.s, `sale #${o.id} total ${total}`, p.s >= 400 ? JSON.stringify(p.b).slice(0, 260) : `TI ${p.b?.taxInvoiceNo ?? p.b?.order?.taxInvoiceNo ?? "-"} kind ${p.b?.taxInvoiceKind ?? p.b?.order?.taxInvoiceKind ?? "-"} VAT ${p.b?.vatAmount ?? p.b?.order?.vatAmount ?? "-"}`);
  return { id: o.id, total, body: p.b };
}

const phases = {
  // A (7 Dec): the opening typed as at 16 Nov and confirmed, every day to 6 Dec posted, the employees
  async A() {
    await clock("2026-12-07", "05:00");
    await ok("AC", "PATCH", "/gl/expense-map", { category: "Electricity and water", accountCode: "6200" }, "map the category rehearsal 1 typed (F5 refuses new ones)");
    for (const [code, debit, credit, memo] of [["1100", 5000, 0, "Drawer float 16 Nov"], ["1200", 452300, 0, "Nabil statement 16 Nov"], ["1210", 187650, 0, "HBL statement 16 Nov"], ["1400", 18400, 0, "Stock count 16 Nov"], ["1600", 1385000, 0, "Equipment at cost"], ["3000", 0, 1800000, "Owner's capital"]])
      await ok("AC", "POST", "/gl/opening/lines", { accountCode: code, debit: debit || undefined, credit: credit || undefined, memo }, `opening ${code}`);
    await ok("A", "POST", "/gl/opening/confirm", undefined, "confirm the opening (typed)");
    await postThrough("2026-12-06");
    for (const [k, name, dept, basic, pan, allow] of [["anita", "Anita Tamang", "service", 22000, "111222333", [{ name: "Dearness", amount: 3000, taxable: true }]], ["ramesh", "Ramesh Bista", "kitchen", 32000, "111222334", []], ["sagar", "Sagar Lama", "school", 35000, "111222335", [{ name: "Transport", amount: 2000, taxable: false }]]]) {
      const e = await ok("A", "POST", "/payroll/employees", { name, joinDate: "2025-06-01", department: dept, pan, otRate: 200 }, `employee ${name}`);
      st.ids[k] = e?.id;
      await ok("A", "POST", `/payroll/employees/${e?.id}/structures`, { effectiveFrom: "2025-06-01", basic, allowances: allow }, `salary ${name} ${basic}`);
    }
    save();
  },
  // B (8 to 12 Dec): school fees: a course, two admissions (instalments; a sponsor), receipts (the sponsor's with TDS), a withdrawal with its credit note, a refund
  async B() {
    await clock("2026-12-08");
    await drawerOpen("2026-12-08");
    const c = await ok("HB", "POST", "/school/courses", { code: "BB-1", name: "Barista Basic", fee: 30000, lengthDays: 15, hours: 45, charges: [{ name: "Exam and certificate", amount: 2000, earned: "end" }] }, "course BB-1 Rs 30,000 + exam 2,000");
    st.ids.course = c?.id;
    const b = await ok("HB", "POST", "/school/batches", { courseId: c?.id, name: "Poush morning", startDate: "2026-12-09", capacity: 6, trainer: "Sagar Lama" }, "batch from 9 Dec");
    st.ids.batch = b?.id;
    const n = await ok("HB", "POST", "/school/enrolments", { batchId: b?.id, newStudent: { name: "Nisha Karki", phone: "9860000011" }, instalments: [{ dueDate: "2026-12-09", amount: 16000 }, { dueDate: "2026-12-20", amount: 16000 }] }, "admission Nisha, two instalments");
    st.ids.nisha = { customerId: n?.customerId, invoice: n?.invoice?.id, enrolment: n?.enrolment?.id ?? n?.id };
    const sp = await ok("A", "POST", "/loyalty/customers", { name: "Himalayan Hotel Pvt Ltd", phone: "014400100", email: "accounts@himalayanhotel.example" }, "sponsor customer");
    st.ids.sponsor = sp?.id;
    await ok("A", "PATCH", `/receivables/customers/${sp?.id}/pan`, { pan: "300000077" }, "sponsor's PAN");
    const k = await ok("HB", "POST", "/school/enrolments", { batchId: b?.id, newStudent: { name: "Bikash Rai" }, billToId: sp?.id, chargeIds: [] }, "admission Bikash, billed to the sponsor");
    st.ids.bikash = { customerId: k?.customerId, invoice: k?.invoice?.id, enrolment: k?.enrolment?.id ?? k?.id };
    const r1 = await ok("HB", "POST", "/receipts", { customerId: n?.customerId, mode: "cash", amount: 16000, allocations: [{ feeInvoiceId: n?.invoice?.id, amount: 16000 }] }, "Nisha pays the first instalment in cash");
    st.ids.nishaReceipt = r1?.id;
    await drawerClose("2026-12-08");
    save();
    await clock("2026-12-10");
    await ok("AC", "POST", "/receipts", { customerId: st.ids.sponsor, mode: "bank", bankAccount: "nabil", reference: "HH-TT-881", amount: 29550, tdsAmount: 450, tdsReference: "eTDS-HH-1", allocations: [{ feeInvoiceId: st.ids.bikash.invoice, amount: 30000 }] }, "sponsor pays by bank, TDS 1.5% (450)");
    await clock("2026-12-12");
    const w = await ok("AC", "POST", `/school/enrolments/${st.ids.nisha.enrolment}/withdraw`, { lastDay: "2026-12-11", reason: "moved to Pokhara" }, "Nisha withdraws after 3 days (credit note)");
    say("  withdrawal:", JSON.stringify(w).slice(0, 300));
    const left = (await call("AC", "GET", `/receipts/${st.ids.nishaReceipt}`)).b;
    say("  receipt unallocated after the credit note:", left?.unallocated);
    if (left?.unallocated > 0) st.ids.refund = (await ok("AC", "POST", "/school/refunds", { receiptId: st.ids.nishaReceipt, amount: left.unallocated, paidVia: "online", bankAccount: "nabil", reference: "NABIL-RF-1", reason: "withdrawn" }, `refund Rs ${left.unallocated} by bank`))?.id;
    save();
  },
  // C (14 to 16 Dec): Mangsir payroll drafted, rules confirmed, approved; the days to 15 Dec posted (the payroll on the month end); salaries paid; VAT switched on from 17 Dec
  async C() {
    await clock("2026-12-14");
    const run = await ok("AC", "POST", "/payroll/runs", { month: "2083-08" }, "Mangsir payroll draft");
    st.ids.runMangsir = run?.id;
    const slips = (await call("AC", "GET", `/payroll/runs/${run?.id}`)).b;
    say("  payslips:", JSON.stringify((slips.payslips ?? slips.slips ?? []).map(s => [s.name ?? s.employee, s.gross, s.tds, s.gratuity, s.net])));
    const rules = (await call("AC", "GET", "/payroll/rules")).b;
    for (const r of rules?.rules ?? []) if (!r.confirmedAt) await ok("AC", "POST", `/payroll/rules/${r.code}/confirm`, undefined, `confirm rule ${r.code}`);
    for (const s of (rules?.slabs ?? []).filter(x => x.fiscalYear === "2083/84" && !x.confirmedAt)) await ok("AC", "POST", `/payroll/slabs/${s.id}/confirm`, undefined, `confirm slab ${s.id}`);
    await must("AC", "POST", `/payroll/runs/${run?.id}/approve`, undefined, 403, "the accountant cannot approve");
    await ok("A", "POST", `/payroll/runs/${run?.id}/approve`, undefined, "the admin approves Mangsir payroll");
    await clock("2026-12-16", "03:00");
    await postThrough("2026-12-15");
    const reg = (await call("AC", "GET", "/payroll/register?month=2083-08")).b;
    say("  register:", JSON.stringify(reg).slice(0, 500));
    for (const k of ["anita", "ramesh", "sagar"]) await ok("AC", "POST", "/payroll/payments", { runId: st.ids.runMangsir, employeeId: st.ids[k], paidVia: "bank", bankAccount: "nabil" }, `salary paid to ${k} (PV, Nabil)`);
    await ok("A", "PATCH", "/gl/settings", { vatNumber: "194139113", vatStartDate: "2026-12-17" }, "VAT number and start date 17 Dec");
    const rate = (await call("AC", "GET", "/gl/tax-rates")).b.find(r => r.tax === "vat");
    await ok("AC", "POST", `/gl/tax-rates/${rate?.id}/confirm`, undefined, "the accountant confirms VAT 13%");
    await must("A", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "switch on" }, 400, "switch on without the exact words");
    await ok("A", "PATCH", "/gl/settings", { vatEnabled: true, confirmText: "SWITCH ON VAT" }, "the admin switches VAT on");
    save();
  },
  // D (17 and 18 Dec): the first VAT day: an abbreviated bill, a named buyer, a bill over the limit, a credit sale and its credit
  // note, a VAT purchase bill; a small hotel stay for the hotel PDFs (invoice, credit note, receipt, statement)
  async D() {
    await clock("2026-12-17");
    await drawerOpen("2026-12-17");
    const menu = Object.fromEntries((await call("ST", "GET", "/menu-items")).b.map(m => [m.name.trim(), m.id]));
    st.ids.abbr = (await sale([{ menuItemId: menu["Latte"], quantity: 2 }], t => [{ mode: "cash", amount: t }])).id;
    st.ids.named = (await sale([{ menuItemId: menu["Latte"], quantity: 2 }], t => [{ mode: "cash", amount: t }], { otherPartyName: "Nepal Tours Pvt Ltd", otherPartyPan: "601112223" })).id;
    st.ids.large = (await sale([{ menuItemId: menu["Latte"], quantity: 45 }], t => [{ mode: "card_nabil", amount: t }])).id;
    st.ids.vatCredit = (await sale([{ menuItemId: menu["Cappuccino"], quantity: 4 }], t => [{ mode: "credit", amount: t }], {}, g.club)).id;
    const inv = (await call("AC", "GET", `/receivables/invoices/${st.ids.vatCredit}`)).b; const it = (inv.items ?? [])[0];
    const cn = await ok("AC", "POST", "/credit-notes", { orderId: st.ids.vatCredit, reason: "one cappuccino was cold", lines: [{ orderItemId: it?.orderItemId ?? it?.id, quantity: 1 }] }, "credit note on the VAT credit invoice");
    say("  credit note:", JSON.stringify({ no: cn?.noteNo, subtotal: cn?.subtotal, vat: cn?.vatAmount, total: cn?.total }));
    st.ids.vatNote = cn?.id;
    await ok("AC", "POST", "/purchase-bills", { supplierId: g.roaster, pan: "602345678", billNumber: "ER-VAT-601", billDate: "2026-12-17", billType: "vat", terms: "credit", creditDays: 30, lines: [{ inventoryItemId: 1, quantity: 2000, amount: 5200, vatAmount: 676 }] }, "VAT purchase bill (input VAT 676)");
    await ok("SUP", "POST", "/cash/payout", { date: "2026-12-17", category: "Dishwashing and cleaning supplies", amount: 260, description: "Dish soap", vendor: "Local shop" }, "petty cash");
    const setup = (await call("A", "GET", "/hotel/setup")).b;
    const room = setup.rooms.find(r => r.name.trim() === "401").id, direct = setup.channels.find(c => c.code === "direct")?.id;
    await drawerClose("2026-12-17");
    await clock("2026-12-17", "08:00");
    const bk = await ok("A", "POST", "/hotel/reservations", { tableId: room, guestName: "Claire Dubois", arrival: "2026-12-17", departure: "2026-12-18", adults: 2, rate: 6000, channelId: direct }, "hotel booking 401");
    st.ids.res = bk?.id;
    await ok("REC", "POST", `/hotel/reservations/${bk?.id}/check-in`, {}, "check-in");
    await clock("2026-12-18", "05:00");
    const hi = await ok("REC", "POST", `/hotel/reservations/${st.ids.res}/invoice`, {}, "hotel invoice");
    st.ids.hInv = hi?.id ?? hi?.invoice?.id;
    const f = (await call("REC", "GET", `/hotel/reservations/${st.ids.res}/folio`)).b;
    const pay = await ok("REC", "POST", `/hotel/reservations/${st.ids.res}/payments`, { kind: "payment", mode: "cash", amount: f.balance }, `hotel payment ${f.balance} cash`);
    st.ids.hPay = pay?.id;
    const hinv = (await call("AC", "GET", `/hotel/invoices/${st.ids.hInv}`)).b;
    const hcn = await ok("AC", "POST", `/hotel/invoices/${st.ids.hInv}/credit-notes`, { reason: "Late breakfast, goodwill", lines: [{ lineId: (hinv.lines ?? [])[0]?.id, amount: 500 }] }, "hotel credit note 500");
    st.ids.hCn = hcn?.id;
    await ok("REC", "POST", `/hotel/reservations/${st.ids.res}/payments`, { kind: "refund", mode: "cash", amount: 500, reason: "goodwill credit" }, "refund the credit to the guest");
    await ok("REC", "POST", `/stays/${f.stayId}/close`, {}, "check-out");
    save();
  },
  // D2: redo of D's bills (the driver read the VAT total from the preview, which gives only the rate): the two bills left
  // unpaid are cancelled, the drawer reopened, the four VAT bills and the credit note made again; the hotel refund and check-out
  async D2() {
    await clock("2026-12-17", "10:00");
    for (const id of [744, 745]) await ok("A", "PATCH", `/orders/${id}/cancel`, { reason: "rehearsal driver error: left unpaid" }, `cancel unpaid bill #${id}`);
    await ok("A", "POST", "/cash/reopen", { date: "2026-12-17", reason: "rehearsal: redo the VAT bills" }, "reopen the drawer of 17 Dec");
    const menu = Object.fromEntries((await call("ST", "GET", "/menu-items")).b.map(m => [m.name.trim(), m.id]));
    st.ids.abbr = (await sale([{ menuItemId: menu["Latte"], quantity: 2 }], t => [{ mode: "cash", amount: t }])).id;
    st.ids.named = (await sale([{ menuItemId: menu["Latte"], quantity: 2 }], t => [{ mode: "cash", amount: t }], { otherPartyName: "Nepal Tours Pvt Ltd", otherPartyPan: "601112223" })).id;
    st.ids.large = (await sale([{ menuItemId: menu["Latte"], quantity: 45 }], t => [{ mode: "card_nabil", amount: t }])).id;
    st.ids.vatCredit = (await sale([{ menuItemId: menu["Cappuccino"], quantity: 4 }], t => [{ mode: "credit", amount: t }], {}, g.club)).id;
    const inv = (await call("AC", "GET", `/receivables/invoices/${st.ids.vatCredit}`)).b; const it = (inv.items ?? [])[0];
    const cn = await ok("AC", "POST", "/credit-notes", { orderId: st.ids.vatCredit, reason: "one cappuccino was cold", lines: [{ orderItemId: it?.orderItemId ?? it?.id, quantity: 1 }] }, "credit note on the VAT credit invoice");
    say("  credit note:", JSON.stringify({ no: cn?.noteNo, subtotal: cn?.subtotal, vat: cn?.vatAmount, total: cn?.total }));
    st.ids.vatNote = cn?.id;
    await drawerClose("2026-12-17");
    await clock("2026-12-18", "05:30");
    await ok("SUP", "POST", `/hotel/reservations/${st.ids.res}/refund`, { amount: 500, mode: "cash", reason: "Goodwill credit note refunded" }, "hotel refund 500 (supervisor)");
    const f = (await call("REC", "GET", `/hotel/reservations/${st.ids.res}/folio`)).b;
    st.ids.hStay = f.stayId;
    await ok("REC", "POST", `/stays/${f.stayId}/close`, {}, "check-out");
    save();
  },
  // E (20 Jan 2027): Poush payroll; every day to 14 Jan posted; Mangsir and Poush closed; the VAT return filed; TDS deposited
  async E() {
    await clock("2027-01-20", "03:00");
    const run = await ok("AC", "POST", "/payroll/runs", { month: "2083-09" }, "Poush payroll draft");
    st.ids.runPoush = run?.id;
    await ok("A", "POST", `/payroll/runs/${run?.id}/approve`, undefined, "the admin approves Poush payroll");
    await postThrough("2027-01-14");
    for (const [y, m] of [[2083, 8], [2083, 9]]) {
      const rv = (await call("AC", "GET", `/gl/months/${y}/${m}`)).b;
      say(`  month ${y}-${m} review: blockers ${JSON.stringify(rv.blockers)} failing ${rv.failing}`, JSON.stringify((rv.checks ?? []).filter(c => !c.ok)).slice(0, 300));
      await ok("AC", "POST", `/gl/months/${y}/${m}/close`, { note: "Rehearsal 1B" }, `close ${y}-${m}`);
    }
    const vr = (await call("AC", "GET", "/reports/vat-return?month=2083-09")).b;
    say("  VAT return Poush:", JSON.stringify(vr).slice(0, 700));
    await ok("AC", "POST", "/tax-payments", { kind: "vat_payment", month: "2083-09", paymentDate: "2027-01-20", bankAccount: "nabil" }, "VAT return filed and paid (Poush)");
    for (const m of ["2083-08", "2083-09"]) await ok("AC", "POST", "/tax-payments", { kind: "tds_deposit", month: m, paymentDate: "2027-01-20", bankAccount: "nabil" }, `TDS deposited for ${m}`);
    save();
  },
  // F (20 Jan, continued): two users at once; emails captured
  async F() {
    const srv = await require("./capture")();
    await clock("2027-01-20", "05:00");
    await drawerOpen("2027-01-20");
    const menu = Object.fromEntries((await call("ST", "GET", "/menu-items")).b.map(m => [m.name.trim(), m.id]));
    const tables = (await call("ST", "GET", "/tables")).b.filter(x => ["ABC", "Testing", "3"].includes((x.name ?? "").trim()));
    // 1. a double click on Pay: two payments of the same bill at once
    const o = (await call("ST", "POST", "/orders", { tableId: tables[0].id, items: [{ menuItemId: menu["Latte"], quantity: 1 }] })).b;
    const vat = (await call("ST", "GET", `/orders/${o.id}/vat-preview`)).b; const t = r2(Number(o.totalAmount) + r2(Number(o.totalAmount) * Number(vat.rate) / 100));
    const [p1, p2] = await Promise.all([1, 2].map(() => call("ST", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: t }] })));
    const rows = (await call("AC", "GET", `/orders/${o.id}`)).b;
    say("double click:", p1.s, p2.s, "payments on the bill:", JSON.stringify(rows.payments ?? rows.orderPayments ?? "?").slice(0, 200), "TI", rows.taxInvoiceNo, "alreadyPaid", p1.b?.alreadyPaid ?? p2.b?.alreadyPaid);
    st.ids.double = o.id;
    // 2. two staff ordering on the same table at the same moment, then the bill
    const [a, b] = await Promise.all([call("ST", "POST", "/orders", { tableId: tables[1].id, items: [{ menuItemId: menu["Americano"], quantity: 1 }] }), call("SUP", "POST", "/orders", { tableId: tables[1].id, items: [{ menuItemId: menu["Milk Tea"], quantity: 2 }] })]);
    say("same table at once:", a.s, b.s, "bills", a.b?.id, b.b?.id, "totals", a.b?.totalAmount, b.b?.totalAmount);
    st.ids.sameA = a.b?.id; st.ids.sameB = b.b?.id;
    // 3. two people post the same day at once
    const [q1, q2] = await Promise.all([call("AC", "POST", "/gl/days/2027-01-15/post", { note: "first" }), call("A", "POST", "/gl/days/2027-01-15/post", { note: "second" })]);
    say("same day posted twice at once:", q1.s, q2.s, JSON.stringify(q1.s >= 400 ? q1.b : q2.b).slice(0, 200));
    // 4. emails: the daily summary, the low-stock alert, a loyalty sign-in code
    const base = L.API;
    for (const pth of ["/alerts/daily-summary?secret=rehearsal-cron", "/alerts/low-stock-check?secret=rehearsal-cron", "/alerts/daily-summary?secret=wrong"]) {
      const r = await fetch(base + pth); say("email", pth.replace(/secret=[^&]+/, "secret=…"), r.status, (await r.text()).slice(0, 160));
    }
    const otp = await fetch(base + "/public/loyalty/request-otp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ phone: "9841000001", email: "priya@example.com" }) });
    say("loyalty code request:", otp.status, (await otp.text()).slice(0, 200));
    await new Promise(r => setTimeout(r, 800));
    srv.close();
    save();
  },
};
(async () => { const ph = process.argv[2]; if (!phases[ph]) throw new Error("phase?"); say(`==== phase ${ph}`); await phases[ph](); L.stop(); })().catch(e => { say("ERROR " + (e?.stack ?? e)); L.stop(); process.exit(1); });
module.exports = { sale, drawerOpen, drawerClose, postThrough, ok, must, clock, say, st, save };
