// Rehearsal 1D: Sulimha's week, after the LHC chain (1, 1B, 1C) on the same copy. Runs on both copies: on main the
// /hotel/books/* routes do not exist (404, logged as "n/a on main"); every LHC-side step is the same on both, so LHC's views
// can be compared. The week straddles the end of Baisakh 2084 so the month-end accrual and its reversal happen.
// Usage: DB=... PORT=... DIST=... node sulweek.js A | B
{ let s = 777; Math.random = () => (s = (s * 16807) % 2147483647) / 2147483647; }
const L = require("./lib"); const fs = require("fs"); const { call, r2 } = L;
const DB = process.env.DB, H2B = !/main/.test(DB);
const STATE = __dirname + `/statesul-${DB}.json`, LOG = __dirname + `/out-sul-${DB}.log`;
const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, "utf8")) : { ids: {}, res: {} };
const g = JSON.parse(fs.readFileSync(__dirname + `/state-${DB}.json`, "utf8")).ids;
const save = () => fs.writeFileSync(STATE, JSON.stringify(st, null, 1));
const say = (...a) => { const s = a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" "); fs.appendFileSync(LOG, s + "\n"); console.log(s.slice(0, 700)); };
async function ok(who, m, p, b, what = "") { const r = await call(who, m, p, b); const na = !H2B && r.s === 404 && p.startsWith("/hotel/books"); say(r.s < 400 ? "ok  " : na ? "n/a " : "FAIL", r.s, what || `${m} ${p}`, r.s >= 400 && !na ? JSON.stringify(r.b).slice(0, 300) : ""); return r.s < 400 ? r.b : null; }
async function must(who, m, p, b, code, what) { const r = await call(who, m, p, b); say(r.s === code ? "ok  " : "FAIL", r.s, `${what} (expect ${code})`, r.s !== code ? JSON.stringify(r.b).slice(0, 260) : ""); return r.b; }
async function clock(d, hh = "04:00") { L.stop(); await L.start(`${d}T${hh}:00Z`); await L.logins(); }
const addDays = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
async function postLhc(to) {
  for (const d of (await call("AC", "GET", "/gl/days")).b.days.filter(x => x.status === "not posted" && x.day <= to).map(x => x.day).sort()) {
    const r = await call("AC", "POST", `/gl/days/${d}/post`, { note: "rehearsal 1D" }); if (r.s !== 201) { say("FAIL", r.s, `LHC post ${d}`, JSON.stringify(r.b).slice(0, 300)); return; }
  }
  say("ok   LHC posted through", to);
}
async function postSul(to) {
  if (!H2B) return;
  const st0 = (await call("AC", "GET", "/hotel/books/days")).b;
  const days = (st0.days ?? []).filter(x => !x.posted && x.day <= to).map(x => x.day).sort();
  for (const d of days) {
    const rv = (await call("AC", "GET", `/hotel/books/days/${d}`)).b;
    const r = await call("AC", "POST", `/hotel/books/days/${d}/post`, {});
    const bad = (r.b?.checks ?? rv.checks ?? []).filter(c => c.agrees === false).map(c => `${c.code}: ${c.ledger} vs ${c.operational}`);
    if (r.s >= 400 || bad.length) say(r.s >= 400 ? "FAIL" : "WARN", r.s, `Sulimha post ${d}`, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : "", bad.join(" | "));
    if (r.s >= 400) return;
  }
  say("ok   Sulimha posted through", to, `(${days.length} days)`);
}
const folio = async id => (await call("REC", "GET", `/hotel/reservations/${id}/folio`)).b;
const setupOf = async () => (await call("A", "GET", "/hotel/setup")).b;

const phases = {
  // A: the books open (chart approved, opening from LHC's ledger and typed lines), every day from 15 Jan posted
  async A() {
    await clock("2027-04-18", "06:00");
    await ok("AC", "POST", "/hotel/books/chart/approve", {}, "the accountant approves Sulimha's chart");
    await ok("AC", "POST", "/hotel/books/opening/fill", {}, "opening filled: S2400 / S2410 from LHC's ledger as at 14 Jan");
    for (const [code, debit, credit, memo] of [["S1100", 25000, 0, "Front-desk cash box 14 Jan"], ["S1200", 640000, 0, "Sulimha Nabil statement 14 Jan"], ["S1210", 210000, 0, "Sulimha HBL statement 14 Jan"]])
      await ok("AC", "POST", "/hotel/books/opening/lines", { accountCode: code, debit: debit || undefined, credit: credit || undefined, memo }, `opening ${code}`);
    const o = H2B ? (await call("AC", "GET", "/hotel/books/opening")).b : null;
    if (o) say("  Sulimha opening draft:", JSON.stringify({ lines: (o.lines ?? []).map(l => [l.accountCode, l.debit, l.credit, l.source]), totalDebit: o.totalDebit, totalCredit: o.totalCredit, balancer: o.balancer }).slice(0, 700));
    await ok("A", "POST", "/hotel/books/opening/confirm", {}, "the admin confirms Sulimha's opening");
    await postLhc("2027-04-17");
    await postSul("2027-04-17");
    save();
  },
  // B: the week (E = Baisakh's last day): bookings in NPR and USD, OTA, agency, deposits on the devices, café breakfasts and
  // a café bill on Sulimha's machine (LHC side), invoices, a credit note, a void, settlements in NPR and USD, a commission
  // paid in USD by a third party, device settlements, cash counts, Sulimha paying LHC, the accrual across the month end
  async B() {
    const E = "2027-05-14", d0 = addDays(E, -3);
    await clock(d0, "02:00");
    await postLhc(addDays(d0, -1));
    await postSul(addDays(d0, -1));
    await clock(d0, "04:00");
    await ok("AC", "POST", "/hotel/fx", { day: d0, sell: 136.25, reason: "rehearsal: NRB not reachable offline" }, `USD rate typed for ${d0} (later days carry it)`);
    const setup = await setupOf();
    const chan = c => setup.channels.find(x => x.code === c);
    const room = n => setup.rooms.find(r => String(r.name).trim() === n)?.id;
    for (const [c, pct] of [["airbnb", 15], ["booking", 15], ["royal_mountain", 10]]) if (chan(c)) await ok("A", "PATCH", `/hotel/channels/${chan(c).id}`, { commissionPct: pct }, `commission ${c} ${pct}%`);
    const bk = async (k, code, rm, nights, rate, extra = {}) => {
      const b = await ok("A", "POST", "/hotel/reservations", { tableId: room(rm), guestName: `Guest ${k}`, arrival: d0, departure: addDays(d0, nights), adults: 2, rate, channelId: chan(code)?.id, bookingRef: code === "direct" ? undefined : `1D-${k}`, breakfastIncluded: true, ...extra }, `book ${k} (${code}, room ${rm}, ${nights} nights at ${extra.currency === "USD" ? "US$ " : "Rs "}${rate})`);
      st.res[k] = b?.id; return b?.id;
    };
    await bk("A", "direct", "103", 2, 5000);
    await bk("B", "airbnb", "301", 2, 6000);
    await bk("C", "direct", "402", 3, 80, { currency: "USD", nationality: "United Kingdom", idType: "passport", idNo: "GB1234567" });
    await bk("D", "royal_mountain", "202", 1, 4500);
    await bk("F", "booking", "303", 1, 5000);
    await bk("G", "direct", "105", 4, 4000); // stays across Baisakh's end: accrued at E, reversed on the 1st
    await ok("REC", "POST", `/hotel/reservations/${st.res.A}/payments`, { kind: "deposit", mode: "nabil_pos", amount: 3000 }, "A: deposit 3,000 on Sulimha's Nabil POS");
    await ok("REC", "POST", `/hotel/reservations/${st.res.G}/payments`, { kind: "deposit", mode: "cash", amount: 2000 }, "G: deposit 2,000 cash at the desk");
    const wrong = await ok("REC", "POST", `/hotel/reservations/${st.res.G}/payments`, { kind: "payment", mode: "cash", amount: 9999 }, "G: a payment typed wrong (9,999)");
    st.ids.wrongPay = wrong?.id;
    for (const k of ["A", "B", "C", "D", "F", "G"]) await ok("REC", "POST", `/hotel/reservations/${st.res[k]}/check-in`, k === "C" ? { nationality: "United Kingdom", idType: "passport", idNo: "GB1234567" } : {}, `${k} check-in`);
    // LHC side: the included breakfasts are billed to Sulimha; a guest's café bill paid on Sulimha's HBL POS
    const items = (await call("ST", "GET", "/menu-items")).b;
    const bf = g.breakfast ?? items.find(i => i.isBreakfast)?.id, latte = items.find(i => i.name.trim() === "Latte")?.id;
    st.ids.bf = [];
    for (const k of ["A", "C"]) {
      const f = await folio(st.res[k]);
      const o = (await call("ST", "POST", "/orders", { tableId: room(k === "A" ? "103" : "402"), items: [{ menuItemId: bf, quantity: 2 }] })).b;
      if (!o?.id) say("FAIL breakfast order", JSON.stringify(o).slice(0, 200));
      await ok("ST", "PATCH", `/orders/${o?.id}/payment`, { paymentStatus: "paid", roomCharge: { stayId: f.stayId, kind: "breakfast", breakfasts: 2 } }, `breakfast for two (${k}) billed to Sulimha`);
      st.ids.bf.push(o?.id);
    }
    const tables = (await call("ST", "GET", "/tables")).b.filter(x => ["ABC", "Testing", "3"].includes((x.name ?? "").trim()));
    await ok("SUP", "POST", "/cash/open", { date: d0, openingBalance: (await call("SUP", "GET", `/cash/day?date=${d0}`)).b.suggestedOpening ?? 0 }, `LHC drawer ${d0}`);
    const cafeOn = async (mode, qty, what) => {
      const o = (await call("ST", "POST", "/orders", { tableId: tables[0].id, items: [{ menuItemId: latte, quantity: qty }] })).b;
      if (!o?.id) say("FAIL café order", JSON.stringify(o).slice(0, 200));
      const vat = (await call("ST", "GET", `/orders/${o.id}/vat-preview`)).b; const base = Number(o.totalAmount), total = vat?.active ? r2(base + r2(base * Number(vat.rate) / 100)) : base;
      await ok("ST", "PATCH", `/orders/${o.id}/payment`, { paymentStatus: "paid", payments: [{ mode, amount: total }] }, `${what}: ${total}`); return { id: o.id, total };
    };
    st.ids.cafeH = await cafeOn("card_sulimha_hbl", 6, "café bill paid on Sulimha's HBL POS");
    st.ids.cafeN = await cafeOn("card_sulimha_nabil", 4, "café bill paid on Sulimha's Nabil POS");
    // G1 on Sulimha's machine: part of today's Nabil bill credited back on the machine
    await ok("A", "POST", `/orders/${st.ids.cafeN.id}/corrections`, { correctionType: "credit", amount: 100, reason: "one latte cold", refundMethod: "machine" }, "credit 100 on the Sulimha Nabil café bill, on the machine (G1)");
    await ok("SUP", "POST", "/cash/close", { date: d0, counted: (await call("SUP", "GET", `/cash/day?date=${d0}`)).b.expected }, `LHC drawer closed ${d0}`);
    save();

    // day 2: D and F leave; the wrong payment is voided; the desk cash is counted
    const d1 = addDays(d0, 1);
    await clock(d1);
    await must("AC", "POST", `/hotel/payments/${st.ids.wrongPay}/void`, { reason: "typed 9,999 by mistake" }, 403, "the accountant cannot void a payment");
    await ok("A", "POST", `/hotel/payments/${st.ids.wrongPay}/void`, { reason: "typed 9,999 by mistake" }, "the admin voids the wrong payment");
    for (const [k, pay] of [["D", { kind: "payment", mode: "agency_credit" }], ["F", { kind: "payment", mode: "nabil_qr" }]]) {
      const inv = await ok("REC", "POST", `/hotel/reservations/${st.res[k]}/invoice`, {}, `${k} invoice`);
      st.ids[`inv${k}`] = inv?.id;
      await ok("REC", "POST", `/hotel/reservations/${st.res[k]}/payments`, { ...pay, amount: Number(inv?.total ?? 0) }, `${k} pays ${inv?.total} (${pay.mode})`);
      await ok("REC", "POST", `/stays/${(await folio(st.res[k])).stayId}/close`, {}, `${k} checks out`);
    }
    const exp1 = (await call("REC", "GET", `/hotel/cash-counts?day=${d0}`)).b;
    say("  cash expected for", d0, JSON.stringify(exp1).slice(0, 200));
    await ok("REC", "POST", "/hotel/cash-counts", { day: d0, counted: Number(exp1?.expected ?? exp1?.today?.expected ?? 2000) }, `desk cash counted for ${d0}`);
    await ok("REC", "POST", "/hotel/device-settlements", { device: "nabil_pos", salesDay: d0, fee: r2((3000 + st.ids.cafeN.total - 100) * 0.0275), bank: "nabil", receivedDay: d1 }, "Sulimha Nabil POS settles the deposit and the café bill, less the café credit");
    save();

    // day 3: A and B leave; a credit note on A; Airbnb pays B net in US dollars; Royal Mountain pays D; LHC side: Sulimha pays the breakfasts
    const d2 = addDays(d0, 2);
    await clock(d2);
    for (const k of ["A", "B"]) {
      const inv = await ok("REC", "POST", `/hotel/reservations/${st.res[k]}/invoice`, {}, `${k} invoice`);
      st.ids[`inv${k}`] = inv?.id;
    }
    const iv = (await call("AC", "GET", `/hotel/invoices/${st.ids.invA}`)).b;
    const line = (iv?.lines ?? [])[0];
    const cn = await ok("AC", "POST", `/hotel/invoices/${st.ids.invA}/credit-notes`, { reason: "noisy room: one night discounted 1,000", lines: [{ lineId: line?.id, amount: 1000 }] }, "credit note 1,000 on A's invoice");
    st.ids.cnA = cn?.id;
    const fa = await folio(st.res.A);
    await ok("REC", "POST", `/hotel/reservations/${st.res.A}/payments`, { kind: "payment", mode: "cash", amount: Number(fa.balance) }, `A pays the balance ${fa.balance} cash`);
    await ok("REC", "POST", `/hotel/reservations/${st.res.B}/payments`, { kind: "payment", mode: "ota_collect", amount: 12000 }, "B: Airbnb collected 12,000");
    for (const k of ["A", "B"]) await ok("REC", "POST", `/stays/${(await folio(st.res[k])).stayId}/close`, {}, `${k} checks out`);
    const usd = r2(10200 / 136.25);
    await ok("AC", "POST", "/hotel/platform-settlements", { channelId: chan("airbnb").id, receivedAs: "net", bank: "nabil", currency: "USD", usdAmount: usd, reference: "AIRBNB-PO-1D", lines: [{ reservationId: st.res.B, bookingAmount: 12000 }] }, `Airbnb pays B net: US$ ${usd} (12,000 less 15%)`);
    await ok("AC", "POST", "/hotel/platform-settlements", { channelId: chan("royal_mountain").id, receivedAs: "full", bank: "hbl", amountReceived: 4500, reference: "RMT-TRF-1D", lines: [{ reservationId: st.res.D, bookingAmount: 4500 }] }, "Royal Mountain pays D in full by HBL");
    // LHC: Sulimha pays the two breakfasts invoiced (from its Nabil account), and transfers the café card money
    const det = (await call("AC", "GET", `/receivables/customers/${g.sulimha}`)).b;
    const openBf = (det?.invoices ?? []).filter(x => st.ids.bf.includes(x.orderId) && x.outstanding > 0);
    const bfTotal = r2(openBf.reduce((t, x) => t + x.outstanding, 0));
    await must("AC", "POST", "/receipts", { customerId: g.sulimha, mode: "bank", bankAccount: "nabil", amount: bfTotal, allocations: openBf.map(x => ({ orderId: x.orderId, amount: x.outstanding })) }, H2B ? 400 : 201, "a receipt from Sulimha without the paying account (H2b asks for it)");
    if (H2B) await ok("AC", "POST", "/receipts", { customerId: g.sulimha, mode: "bank", bankAccount: "nabil", amount: bfTotal, allocations: openBf.map(x => ({ orderId: x.orderId, amount: x.outstanding })), sulimhaAccount: "S1200" }, `Sulimha pays LHC ${bfTotal} for the breakfasts (from S1200)`);
    const hblGross = st.ids.cafeH.total;
    await ok("AC", "POST", "/settlements", { machine: "sulimha_hbl_pos", day: d0, received: r2(hblGross * 0.97), settledOn: d2, reference: "SUL-HBL-1D", expectedGross: hblGross, bankAccount: "hbl", sulimhaAccount: "S1210" }, `Sulimha transfers the HBL café money ${hblGross} less 3% (from S1210)`);
    save();

    // day 4 (E, Baisakh's last day): C leaves paying by HBL transfer; F's commission billed by Booking.com paid in USD on a third party's card
    await clock(E);
    const invC = await ok("REC", "POST", `/hotel/reservations/${st.res.C}/invoice`, {}, "C invoice (USD booking)");
    st.ids.invC = invC?.id;
    await ok("REC", "POST", `/hotel/reservations/${st.res.C}/payments`, { kind: "payment", mode: "bank_transfer", bank: "hbl", amount: Number(invC?.total ?? 0) }, `C pays ${invC?.total} by transfer to Sulimha's HBL`);
    await ok("REC", "POST", `/stays/${(await folio(st.res.C)).stayId}/close`, {}, "C checks out");
    const cm = (await call("AC", "GET", "/hotel/commissions?status=")).b;
    const open = (cm.lines ?? []).find(l => l.status === "open" && l.reservationId === st.res.F);
    if (open) await ok("AC", "POST", `/hotel/commissions/${open.id}/pay`, { bank: "third_party", reference: "Relative's card, Booking.com invoice BK-1D", currency: "USD", usdAmount: r2(Number(open.amount) / 136.25) }, `F's commission ${open.amount} paid in USD on a third party's card`);
    else say("FAIL no open commission for F");
    await ok("REC", "POST", "/hotel/device-settlements", { device: "nabil_qr", salesDay: d1, fee: 0, bank: "nabil", receivedDay: E }, "Sulimha Nabil QR settles F's payment");
    save();

    // after the week: post both books through the 1st of Jestha (the accrual and its reversal), reports and prints
    await clock(addDays(E, 2), "03:00");
    await ok("A", "POST", "/payroll/no-payroll", { month: "2084-01", reason: "rehearsal 1D: Baisakh payroll not part of this test" }, "Baisakh marked no payroll (rehearsal only)");
    await postLhc(addDays(E, 1));
    await postSul(addDays(E, 1));
    if (H2B) {
      const acc = (await call("AC", "GET", `/hotel/books/days/${E}`)).b;
      say("  Sulimha's day E (accrual):", JSON.stringify((acc.entries ?? acc.drafts ?? []).filter(x => /accru/i.test(x.narration ?? "")).map(x => [x.narration, x.lines])).slice(0, 600));
      for (const [name, q] of [["sulimha-trial-balance", `from=2027-01-15&to=${addDays(E, 1)}`], ["sulimha-profit-loss", `from=2027-01-15&to=${addDays(E, 1)}`], ["sulimha-balance-sheet", `to=${addDays(E, 1)}`]])
        for (const fmt of ["xlsx", "pdf"]) { const r = await L.raw("AC", `/reports/export/${name}?format=${fmt}&${q}`); say(r.s === 200 ? "ok  " : "FAIL", r.s, `export ${name} ${fmt}: ${r.buf.length} bytes`); if (r.s === 200) fs.writeFileSync(`${__dirname}/out/${DB}-${name}.${fmt}`, r.buf); }
    }
    say("  Sulimha books days:", JSON.stringify(H2B ? ((await call("AC", "GET", "/hotel/books/days")).b.lhcUnmirrored ?? []) : "n/a").slice(0, 300));
    save();
  },
};
(async () => { const ph = process.argv[2]; if (!phases[ph]) throw new Error("phase?"); say(`==== sulimha phase ${ph}`); await phases[ph](); L.stop(); })().catch(e => { say("CRASH", String(e?.stack ?? e).slice(0, 800)); L.stop(); process.exit(1); });
