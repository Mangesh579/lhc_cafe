{ let s = 12345; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; } // 1D: the same choices in both runs
// Rehearsal 1C on reh1c (a fresh copy of rehearsal 1B's end: VAT on from 17 Dec, Mangsir and Poush closed), the main-1c build:
// refunds of card and QR bills, payroll with an advance, a fine and overtime, a VAT credit carried forward.
// Usage: node gen1c.js A | B | C | D
const L = require("./lib"); const fs = require("fs"); const { call, r2 } = L;
const STATE = __dirname + `/state1c-${process.env.DB}.json`, LOG = __dirname + `/out-1c-${process.env.DB}.log`;
const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { ids: {} };
const b1 = JSON.parse(fs.readFileSync(__dirname + `/state1b-${process.env.DB}.json`, "utf8")).ids, g = JSON.parse(fs.readFileSync(__dirname + `/state-${process.env.DB}.json`, "utf8")).ids;
const save = () => fs.writeFileSync(STATE, JSON.stringify(st, null, 1));
const say = (...a) => { const s = a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" "); fs.appendFileSync(LOG, s + "\n"); console.log(s.slice(0, 900)); };
async function ok(who, m, p, b, what = "") { const r = await call(who, m, p, b); say(r.s < 400 ? "ok  " : "FAIL", r.s, what || `${m} ${p}`, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : ""); return r.b; }
async function must(who, m, p, b, code, what) { const r = await call(who, m, p, b); say(r.s === code ? "ok  " : "FAIL", r.s, `${what} (expect ${code})`, JSON.stringify(r.b).slice(0, 260)); return r.b; }
async function clock(d, hh = "04:00") { L.stop(); await L.start(`${d}T${hh}:00Z`); await L.logins(); }
async function postThrough(to) {
  const days = (await call("AC", "GET", "/gl/days")).b.days.filter(x => x.status === "not posted" && x.day <= to).map(x => x.day).sort();
  for (const d of days) {
    const rv = (await call("AC", "GET", `/gl/days/${d}`)).b;
    const r = await call("AC", "POST", `/gl/days/${d}/post`, { note: "rehearsal 1C" });
    const recon = (rv.reconciliation ?? []).filter(c => !c.ok && !c.info).map(c => `${c.check}: ${c.ledger} vs ${c.operational}`);
    const probs = (rv.problems ?? []).filter(p => p.code !== "drawer_open" && p.code !== "no_recipe_cost").map(p => `${p.level}:${p.message}`);
    say(r.s === 201 ? "ok  " : "FAIL", r.s, `post ${d}`, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : "", recon.length ? "RECON " + recon.join(" | ") : "", probs.length ? "PROBLEMS " + probs.join(" | ").slice(0, 400) : "");
    if (r.s >= 400) return false;
  }
  return true;
}
async function drawerOpen(d) { const p = (await call("SUP", "GET", `/cash/day?date=${d}`)).b; if (!p.record) await ok("SUP", "POST", "/cash/open", { date: d, openingBalance: p.suggestedOpening ?? 0 }, `open drawer ${d} (${p.suggestedOpening})`); }
async function drawerClose(d) { const p = (await call("SUP", "GET", `/cash/day?date=${d}`)).b; await ok("SUP", "POST", "/cash/close", { date: d, counted: Number(p.expected) }, `close drawer ${d} counted ${p.expected} (refunds ${p.refunds})`); return p; }
async function sale(items, pays, extra = {}) {
  const tables = (await call("ST", "GET", "/tables")).b.filter(x => ["ABC", "Testing"].includes((x.name ?? "").trim()));
  const o = (await call("ST", "POST", "/orders", { tableId: tables[Math.floor(Math.random() * tables.length)].id, items })).b;
  const vat = (await call("ST", "GET", `/orders/${o.id}/vat-preview`)).b; const base = Number(o.totalAmount);
  const total = vat?.active ? r2(base + r2(base * Number(vat.rate) / 100)) : base;
  const p = await call("ST", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: pays(total), ...extra });
  say(p.s === 200 ? "ok  " : "FAIL", p.s, `sale #${o.id} total ${total}`, p.s >= 400 ? JSON.stringify(p.b).slice(0, 200) : `TI ${p.b?.taxInvoiceNo ?? p.b?.order?.taxInvoiceNo} VAT ${p.b?.vatAmount ?? p.b?.order?.vatAmount}`);
  return { id: o.id, total };
}
const menuOf = async () => Object.fromEntries((await call("ST", "GET", "/menu-items")).b.map(m => [m.name.trim(), m.id]));

const phases = {
  async A() {
    await clock("2027-01-21");
    // the 1B copy left two test bills open on tables R1/R2 and table ABC; they are cancelled (unpaid) so the tables are free
    for (const o of ((await call("A", "GET", "/orders?active=1")).b ?? []).filter(o => o.paymentStatus === "pending")) await call("A", "PATCH", `/orders/${o.id}/cancel`, { reason: "rehearsal 1B concurrency test bill" });
    await drawerOpen("2027-01-21");
    const m = await menuOf();
    st.ids.card = await sale([{ menuItemId: m["Latte"], quantity: 2 }], t => [{ mode: "card_nabil", amount: t }]);
    st.ids.qr = await sale([{ menuItemId: m["Latte"], quantity: 3 }], t => [{ mode: "nabil_qr", amount: t }]);
    st.ids.split = await sale([{ menuItemId: m["Latte"], quantity: 4 }], t => [{ mode: "cash", amount: 300 }, { mode: "card_hbl", amount: r2(t - 300) }]);
    st.ids.cardKeep = await sale([{ menuItemId: m["Americano"], quantity: 3 }], t => [{ mode: "card_nabil", amount: t }]);
    st.ids.advance = (await ok("AC", "POST", "/payroll/advances", { employeeId: b1.anita, amount: 5000, instalment: 2000, paidVia: "drawer", reason: "family emergency" }, "advance 5,000 to Anita from the drawer, 2,000 a month"))?.id;
    await ok("AC", "POST", "/purchase-bills", { supplierId: g.roaster, pan: "602345678", billNumber: "ER-VAT-777", billDate: "2027-01-21", billType: "vat", terms: "credit", creditDays: 30, lines: [{ inventoryItemId: 1, quantity: 40000, amount: 100000, vatAmount: 13000 }] }, "VAT purchase bill 1,00,000 + VAT 13,000 (a Magh credit)");
    await drawerClose("2027-01-21");
    save();
  },
  async B() {
    await clock("2027-01-22", "03:00");
    await postThrough("2027-01-21");
    // 21 Jan's machines settle today, less their fee (Nabil 2.75%, HBL 3%); QR in full
    const gross = async (id, mode) => Number(((await call("AC", "GET", `/orders/${id}`)).b.payments ?? []).find(p => p.mode === mode)?.amount ?? 0);
    const nab = r2(await gross(st.ids.card.id, "card_nabil") + await gross(st.ids.cardKeep.id, "card_nabil")), hbl = await gross(st.ids.split.id, "card_hbl"), qr = await gross(st.ids.qr.id, "nabil_qr");
    await ok("AC", "POST", "/settlements", { machine: "nabil_pos", day: "2027-01-21", received: r2(nab * 0.9725), settledOn: "2027-01-22", reference: "NBL-0121", expectedGross: nab, bankAccount: "nabil" }, `Nabil POS ${nab} less 2.75%`);
    await ok("AC", "POST", "/settlements", { machine: "hbl_pos", day: "2027-01-21", received: r2(hbl * 0.97), settledOn: "2027-01-22", reference: "HBL-0121", expectedGross: hbl, bankAccount: "hbl" }, `HBL POS ${hbl} less 3%`);
    await ok("AC", "POST", "/settlements", { machine: "qr", day: "2027-01-21", received: qr, settledOn: "2027-01-22", reference: "QR-0121", expectedGross: qr, bankAccount: "nabil" }, `QR ${qr}`);
    await drawerOpen("2027-01-22");
    const before = (await call("SUP", "GET", "/cash/day?date=2027-01-22")).b.expected;
    // the refunds
    // G1 (1D): every card or QR refund says how the money went back
    await must("A", "PATCH", `/orders/${st.ids.card.id}/cancel`, { reason: "card bill" }, 400, "cancel the card bill: asks how it was refunded (G1)");
    await must("A", "PATCH", `/orders/${st.ids.card.id}/cancel`, { reason: "card bill", refundMethod: "machine" }, 400, "on the machine: refused, today's Nabil takings are Rs 0");
    await ok("A", "PATCH", `/orders/${st.ids.card.id}/cancel`, { reason: "card bill: guest refunded by bank transfer", refundMethod: "bank", refundBank: "nabil" }, "cancel the card bill, refunded from Nabil");
    await must("A", "POST", `/orders/${st.ids.qr.id}/corrections`, { correctionType: "credit", amount: 226, reason: "QR bill: one latte refunded" }, 400, "credit 226 on the QR bill: asks how (G1)");
    await ok("A", "POST", `/orders/${st.ids.qr.id}/corrections`, { correctionType: "credit", amount: 226, reason: "QR bill: one latte refunded", refundMethod: "bank", refundBank: "hbl" }, "credit 226 on the QR bill, refunded from HBL");
    const c3 = await call("A", "PATCH", `/orders/${st.ids.split.id}/cancel`, { reason: "split bill cancelled" });
    say(c3.s === 400 && c3.b?.needsRefundFrom && (c3.b?.cardParts ?? []).length === 1 ? "ok  " : "FAIL", c3.s, "cancel the split bill: asks for the cash part and shows the card part", JSON.stringify(c3.b).slice(0, 200));
    await ok("A", "PATCH", `/orders/${st.ids.split.id}/cancel`, { reason: "split bill cancelled", refundFrom: "drawer", refundMethod: "bank", refundBank: "hbl" }, "cancel the split bill: cash from the drawer, the card part from HBL");
    // a machine refund that today's takings cover: nets today's Nabil settlement
    const mm = await menuOf();
    st.ids.card22 = await sale([{ menuItemId: mm["Latte"], quantity: 5 }], t => [{ mode: "card_nabil", amount: t }]);
    await ok("A", "POST", `/orders/${st.ids.card22.id}/corrections`, { correctionType: "credit", amount: 113, reason: "one latte cold", refundMethod: "machine" }, "credit 113 on today's card bill, on the machine");
    await ok("A", "POST", `/orders/${st.ids.cardKeep.id}/corrections`, { correctionType: "credit", amount: 100, reason: "too strong", refundMethod: "machine" }, "credit 100 on yesterday's settled card bill, on the machine (today's takings cover it)");
    await must("A", "PATCH", `/orders/${st.ids.card.id}/cancel`, { reason: "again" }, 400, "a cancelled bill cannot be cancelled again");
    const d = (await call("SUP", "GET", "/cash/day?date=2027-01-22")).b;
    say("  drawer 22 Jan: expected before the refunds", before, "after", d.expected, "refunds", d.refunds, "movements", JSON.stringify(d.movements.map(x => [x.kind, x.amount, x.accountCode])));
    const ref = d.movements.find(x => x.kind.startsWith("refund"));
    if (ref) await must("SUP", "POST", `/cash/movements/${ref.id}/void`, { reason: "try" }, 400, "a refund cannot be voided on its own");
    await drawerClose("2027-01-22");
    save();
  },
  async C() {
    await clock("2027-01-23", "03:00");
    await postThrough("2027-01-22");
    await clock("2027-02-13", "03:00");
    const run = await ok("AC", "POST", "/payroll/runs", { month: "2083-10" }, "Magh payroll draft");
    st.ids.runMagh = run?.id;
    const slips = (await call("AC", "GET", `/payroll/runs/${run?.id}`)).b;
    const list = slips.payslips ?? slips.slips ?? slips.list ?? [];
    const slipOf = name => list.find(x => (x.name ?? x.employee ?? "").startsWith(name));
    say("  slips:", JSON.stringify(list.map(x => [x.name ?? x.employee, x.gross, x.advanceRecovery, x.tds, x.net])).slice(0, 400));
    const ramesh = slipOf("Ramesh"), anita = slipOf("Anita");
    await ok("AC", "PATCH", `/payroll/payslips/${ramesh?.payslipId ?? ramesh?.id}`, { otHours: 6 }, "overtime 6 hours for Ramesh at Rs 200");
    await must("AC", "PATCH", `/payroll/payslips/${anita?.payslipId ?? anita?.id}`, { fine: 300, fineReason: "late three times" }, 403, "the accountant cannot fine");
    await must("A", "PATCH", `/payroll/payslips/${anita?.payslipId ?? anita?.id}`, { fine: 300 }, 400, "a fine without a reason");
    await ok("A", "PATCH", `/payroll/payslips/${anita?.payslipId ?? anita?.id}`, { fine: 300, fineReason: "late three times" }, "the admin fines Anita 300, with a reason");
    await ok("A", "POST", `/payroll/runs/${run?.id}/approve`, undefined, "the admin approves Magh payroll");
    const reg = (await call("AC", "GET", "/payroll/register?month=2083-10")).b;
    say("  register:", JSON.stringify((reg.list ?? []).map(x => [x.name, x.gross, x.otAmount, x.advanceRecovery, x.fine, x.tds, x.net])));
    save();
  },
  // C2: the run was approved before the overtime and the fine (the driver read the payslips from a route that does not list
  // them): the admin reopens it, the overtime and the fine are entered by payslip, and it is approved again
  async C2() {
    await clock("2027-02-13", "05:00");
    await ok("A", "POST", `/payroll/runs/${st.ids.runMagh}/reopen`, { reason: "rehearsal 1C: overtime and a fine to add" }, "the admin reopens Magh payroll");
    const list = (await call("AC", "GET", "/payroll/register?month=2083-10")).b.list ?? [];
    const pid = n => list.find(x => x.name.startsWith(n))?.payslipId;
    await ok("AC", "PATCH", `/payroll/payslips/${pid("Ramesh")}`, { otHours: 6 }, "overtime 6 hours for Ramesh at Rs 200");
    await must("AC", "PATCH", `/payroll/payslips/${pid("Anita")}`, { fine: 300, fineReason: "late three times" }, 403, "the accountant cannot fine");
    await must("A", "PATCH", `/payroll/payslips/${pid("Anita")}`, { fine: 300 }, 400, "a fine without a reason");
    await ok("A", "PATCH", `/payroll/payslips/${pid("Anita")}`, { fine: 300, fineReason: "late three times" }, "the admin fines Anita 300, with a reason");
    await ok("A", "POST", `/payroll/runs/${st.ids.runMagh}/approve`, undefined, "the admin approves Magh payroll again");
    const reg = (await call("AC", "GET", "/payroll/register?month=2083-10")).b;
    say("  register (name, gross, OT, advance recovery, fine, TDS, net):", JSON.stringify((reg.list ?? []).map(x => [x.name, x.gross, x.otAmount, x.advanceRecovery, x.fine, x.tds, x.net])));
    save();
  },
  // D2 (with the VAT book fix): Magh closes and files a credit (Rs 0); Falgun (already closed, no VAT) files nil and carries it;
  // Chaitra: a big VAT sale; its return pays the output less the credit brought forward
  async D() {
    await clock("2027-02-20", "04:00");
    await drawerOpen("2027-02-20");
    const m = await menuOf();
    st.ids.big = await sale(Array.from({ length: 6 }, () => ({ menuItemId: m["Latte"], quantity: 100 })), t => [{ mode: "card_nabil", amount: t }], { otherPartyName: "Nepal Tours Pvt Ltd", otherPartyPan: "601112223" });
    await drawerClose("2027-02-20");
    await clock("2027-03-18", "03:00");
    await ok("A", "POST", "/payroll/no-payroll", { month: "2083-11", reason: "rehearsal 1D: Falgun payroll not part of this test" }, "Falgun marked no payroll (rehearsal only)");
    await postThrough("2027-03-14");
    await must("AC", "POST", "/gl/months/2083/11/close", { note: "Rehearsal 1D" }, 400, "D6: Falgun cannot close while Magh is open");
    let rv = (await call("AC", "GET", "/gl/months/2083/10")).b;
    say("  Magh review: blockers", JSON.stringify(rv.blockers), "failing", rv.failing, JSON.stringify((rv.checks ?? []).filter(c => !c.ok)).slice(0, 300));
    await ok("AC", "POST", "/gl/months/2083/10/close", { note: "Rehearsal 1D" }, "close Magh");
    say("  VAT return Magh:", JSON.stringify((await call("AC", "GET", "/reports/vat-return?month=2083-10")).b.summary ?? {}).slice(0, 500));
    st.ids.vatMagh = await ok("AC", "POST", "/tax-payments", { kind: "vat_payment", month: "2083-10", paymentDate: "2027-03-18", bankAccount: "nabil" }, "Magh VAT return filed (a credit, Rs 0)");
    rv = (await call("AC", "GET", "/gl/months/2083/11")).b;
    say("  Falgun review: blockers", JSON.stringify(rv.blockers), "failing", rv.failing);
    await ok("AC", "POST", "/gl/months/2083/11/close", { note: "Rehearsal 1D" }, "close Falgun (Magh is closed now)");
    say("  VAT return Falgun:", JSON.stringify((await call("AC", "GET", "/reports/vat-return?month=2083-11")).b.summary ?? {}).slice(0, 500));
    st.ids.vatFalgun = await ok("AC", "POST", "/tax-payments", { kind: "vat_payment", month: "2083-11", paymentDate: "2027-03-18", bankAccount: "nabil" }, "Falgun VAT return filed: payable less the credit");
    await clock("2027-04-17", "03:00");
    await ok("A", "POST", "/payroll/no-payroll", { month: "2083-12", reason: "rehearsal 1D: Chaitra payroll not part of this test" }, "Chaitra marked no payroll (rehearsal only)");
    await postThrough("2027-04-13");
    await ok("AC", "POST", "/gl/months/2083/12/close", { note: "Rehearsal 1D" }, "close Chaitra");
    st.ids.vatChaitra = await ok("AC", "POST", "/tax-payments", { kind: "vat_payment", month: "2083-12", paymentDate: "2027-04-17", bankAccount: "nabil" }, "Chaitra VAT return filed (nil)");
    await clock("2027-04-18", "03:00");
    await postThrough("2027-04-17");
    save();
  },
};
(async () => { const ph = process.argv[2]; say(`==== phase ${ph}`); await phases[ph](); L.stop(); })().catch(e => { say("ERROR " + (e?.stack ?? e)); L.stop(); process.exit(1); });
