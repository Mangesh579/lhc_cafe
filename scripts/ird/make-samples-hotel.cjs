// IRD pack (SulimhaDesk, owner 2026-12-15), Part 4: Sulimha Durbar's hotel samples, made on the LOCAL TEST COPY only
// (API :3000 on a restored dump), never on the live app: the SD series there must stay gap-free.
// Run: node scripts/ird/make-samples-hotel.js <out folder>   (Node 22: global fetch). Every record is test data:
// buyers and guests "Sample ...", reasons "(sample)", users qa_*. The café's samples are made by make-samples.js.
const path = require("path"); const fs = require("fs");
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const API = process.env.API ?? "http://localhost:3000/api";
const log = []; const say = (...a) => { const s = a.join(" "); log.push(s); console.log(s); };

async function login(u, p) { const r = await fetch(API + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u, password: p }) }); return (await r.json()).token; }
const call = async (tok, method, p, body) => {
  const r = await fetch(API + p, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tok}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
// a step that must work: stops the script with the server's answer otherwise
const must = async (what, p) => { const r = await p; if (r.status >= 300) { say("FAILED", what, r.status, JSON.stringify(r.body).slice(0, 300)); throw new Error(what); } return r.body; };
const save = (name, buf) => { fs.writeFileSync(path.join(OUT, name), buf); say("saved", name, buf.length, "bytes"); };
const file = no => no.replace(/\//g, "-");
const nepalToday = () => new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10);
const addDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

(async () => {
  const admin = await login("qa_admin", "QaAdmin#2026"), rec = await login("qa_reception", "Password#1"), acct = await login("qa_accountant", "Password#1");
  const day = nepalToday(), next = addDay(day, 1);
  say(`hotel samples on ${day} (test copy), API ${API}`);

  // a free, ready room for tonight; a booking at Rs 5,650 a night (room prices include 13% VAT)
  const setup = await must("setup", call(admin, "GET", "/hotel/setup"));
  const rooms = (setup.rooms ?? []).map(r => r.tableId ?? r.id).filter(Boolean);
  async function book(guestName) {
    for (const tableId of rooms) {
      const r = await call(rec, "POST", "/hotel/reservations", { tableId, guestName, arrival: day, departure: next, adults: 1, rate: 5650, nationality: "Nepal" });
      if (r.status !== 201 && r.status !== 200) continue;
      await call(rec, "POST", `/hotel/rooms/${tableId}/status`, { status: "ready" });
      const ci = await call(rec, "POST", `/hotel/reservations/${r.body.id}/check-in`, { idType: "citizenship", idNo: "SAMPLE-0001" });
      if (ci.status >= 300) { say("check-in refused in room", tableId, JSON.stringify(ci.body).slice(0, 200)); await call(rec, "POST", `/hotel/reservations/${r.body.id}/cancel`, { reason: "sample setup (test data)" }); continue; }
      say("booking", r.body.id, guestName, "room table", tableId, "checked in");
      return r.body.id;
    }
    throw new Error("no free room for the sample booking");
  }

  // ── stay 1: room tax invoice, extras invoice with 13% on top, credit note, receipt, reprint, rename, statement ──
  const s1 = await book("Sample Guest One");
  await must("extra 1", call(rec, "POST", `/hotel/reservations/${s1}/folio-lines`, { description: "Airport pickup (sample)", unitAmount: 1500, quantity: 1, includesVat: false }));
  await must("extra 2", call(rec, "POST", `/hotel/reservations/${s1}/folio-lines`, { description: "Laundry (sample)", unitAmount: 400, quantity: 1, includesVat: false }));
  const room1 = await must("room invoice", call(rec, "POST", `/hotel/reservations/${s1}/invoice`, { buyerName: "Sample Traders Pvt. Ltd.", buyerPan: "609000001", buyerAddress: "Patan (sample)" }));
  say("room invoice", room1.invoiceNo, "Rs.", room1.total, "VAT", room1.vat);
  // the guest's name corrected after a bill was issued: admin only, with a reason; the issued invoice keeps its buyer
  await must("rename", call(admin, "PATCH", `/hotel/reservations/${s1}`, { guestName: "Sample Guest One Shrestha", reason: "Surname missed at booking (sample)" }));
  say("guest renamed: Sample Guest One -> Sample Guest One Shrestha");
  const ext1 = await must("extras invoice", call(rec, "POST", `/hotel/reservations/${s1}/invoice`, { extras: true, addVat: true }));
  say("extras invoice (13% on top)", ext1.invoiceNo, "Rs.", ext1.total, "VAT", ext1.vat);
  const night = (room1.lines ?? []).find(l => l.kind === "night");
  const cn = await must("credit note", call(acct, "POST", `/hotel/invoices/${room1.id}/credit-notes`, { reason: "Goodwill discount on the night (sample)", lines: [{ lineId: night.id, amount: 565 }] }));
  say("credit note", cn.noteNo, "Rs.", cn.total);
  const folio1 = await must("folio", call(rec, "GET", `/hotel/reservations/${s1}/folio`));
  const due1 = Number(folio1.balanceDue ?? folio1.balance ?? (Number(room1.total) - 565 + Number(ext1.total)));
  const pay1 = await must("payment", call(rec, "POST", `/hotel/reservations/${s1}/payments`, { kind: "payment", mode: "cash", amount: Math.round(due1 * 100) / 100 }));
  say("payment receipt", pay1.receiptNo, "Rs.", pay1.amount);

  // originals (anyone allowed to print), then the admin's reprint "COPY OF ORIGINAL - 1"
  save(`1-hotel-room-tax-invoice-${file(room1.invoiceNo)}.pdf`, await must("print room", call(rec, "POST", `/hotel/invoices/${room1.id}/print`, {})));
  save(`2a-hotel-extras-tax-invoice-vat-on-top-${file(ext1.invoiceNo)}.pdf`, await must("print extras", call(rec, "POST", `/hotel/invoices/${ext1.id}/print`, {})));
  save(`4-reprint-${file(room1.invoiceNo)}-copy-1.pdf`, await must("reprint", call(admin, "POST", `/hotel/invoices/${room1.id}/print`, { reason: "Guest asked for a copy (sample)" })));
  save(`5-hotel-credit-note-${file(cn.noteNo)}.pdf`, await must("print note", call(acct, "POST", `/hotel/credit-notes/${cn.id}/print`, {})));
  save(`6-payment-receipt-${file(pay1.receiptNo)}.pdf`, await must("print receipt", call(rec, "POST", `/hotel/payments/${pay1.id}/print`, {})));
  save(`7-guest-statement-booking-${s1}.pdf`, await must("statement", call(rec, "POST", `/hotel/reservations/${s1}/statement`, {})));

  // ── stay 2: extras invoice whose amounts already include 13% VAT ──
  const s2 = await book("Sample Guest Two");
  await must("extra 3", call(rec, "POST", `/hotel/reservations/${s2}/folio-lines`, { description: "Dinner set (sample)", unitAmount: 1130, quantity: 1, includesVat: true }));
  const room2 = await must("room invoice 2", call(rec, "POST", `/hotel/reservations/${s2}/invoice`, {}));
  const ext2 = await must("extras invoice 2", call(rec, "POST", `/hotel/reservations/${s2}/invoice`, { extras: true, addVat: false }));
  say("room invoice", room2.invoiceNo, "; extras invoice (already includes VAT)", ext2.invoiceNo, "Rs.", ext2.total, "VAT", ext2.vat);
  save(`2b-hotel-extras-tax-invoice-vat-included-${file(ext2.invoiceNo)}.pdf`, await must("print extras 2", call(rec, "POST", `/hotel/invoices/${ext2.id}/print`, {})));
  // F1: the room invoice credited in full (the guest moved to another hotel), then reprinted: "CANCELLED BY CREDIT NOTE ..."
  await must("print room 2", call(rec, "POST", `/hotel/invoices/${room2.id}/print`, {}));
  const cn2 = await must("full credit note", call(acct, "POST", `/hotel/invoices/${room2.id}/credit-notes`, { reason: "Booking cancelled after invoicing, full credit (sample)",
    lines: (room2.lines ?? []).map(l => ({ lineId: l.id, amount: Number(l.amount) })) }));
  say("full credit note", cn2.noteNo, "Rs.", cn2.total, "on", room2.invoiceNo, "Rs.", room2.total);
  save(`4b-reprint-fully-credited-${file(room2.invoiceNo)}-copy-1.pdf`, await must("reprint 2", call(admin, "POST", `/hotel/invoices/${room2.id}/print`, { reason: "Copy for the guest's file (sample)" })));
  // F5: a payment typed twice and voided by the admin (in the booking history and the audit log)
  const dup = await must("payment to void", call(rec, "POST", `/hotel/reservations/${s2}/payments`, { kind: "payment", mode: "cash", amount: 500 }));
  await must("void", call(admin, "POST", `/hotel/payments/${dup.id}/void`, { reason: "Entered twice by mistake (sample)" }));
  say("payment voided", dup.receiptNo, "Rs.", dup.amount);

  // ── counter sales to non-guests (paid in full at the sale; the invoice is the receipt) ──
  const items = [["Pashmina scarf (sample)", 2500], ["Postcard set (sample)", 300], ["Handmade paper diary (sample)", 750], ["Singing bowl (sample)", 4200]];
  let firstCounter = null;
  for (let i = 1; i <= 16; i++) {
    const [description, unitPrice] = items[i % items.length]; const qty = 1 + (i % 3); const addVat = i % 4 !== 0;
    const total = Math.round(unitPrice * qty * (addVat ? 1.13 : 1) * 100) / 100;
    const sale = await must(`counter sale ${i}`, call(rec, "POST", "/hotel/counter-sales", {
      buyerName: `Sample Buyer ${String(i).padStart(2, "0")}`, addVat, lines: [{ description, quantity: qty, unitPrice }], payments: [{ mode: i % 2 ? "cash" : "nabil_pos", amount: total }] }));
    firstCounter ??= sale;
  }
  say("counter sales: 16 made, first", firstCounter.invoiceNo ?? firstCounter.invoice?.invoiceNo);
  const fcId = firstCounter.id ?? firstCounter.invoice?.id;
  save(`3-counter-sale-tax-invoice-${file(firstCounter.invoiceNo ?? firstCounter.invoice.invoiceNo)}.pdf`, await must("print counter", call(rec, "POST", `/hotel/invoices/${fcId}/print`, {})));

  // ── registers for the day (only sample documents are dated today on the test copy) ──
  for (const [n, rep, f] of [["8-hotel-sales-register", "hotel-sales-register", "pdf"], ["8-hotel-sales-register", "hotel-sales-register", "xlsx"],
    ["10a-payments-by-mode", "hotel-payments", "pdf"], ["10b-deposits-held", "hotel-deposits", "pdf"], ["11-sulimha-audit-trail", "sulimha-audit-trail", "pdf"], ["11-sulimha-audit-trail", "sulimha-audit-trail", "xlsx"],
    ["12-sample-invoices-and-credit-notes", "hotel-sales-register", "xlsx"]]) {
    const r = await call(acct, "GET", `/reports/export/${rep}?from=${day}&to=${day}&format=${f}`);
    if (r.status === 200) save(`${n}.${f}`, r.body); else say(rep, f, r.status, JSON.stringify(r.body).slice(0, 200));
  }
  fs.writeFileSync(path.join(OUT, "samples-log-hotel.txt"), log.join("\n") + "\n");
})().catch(e => { console.error(e); fs.writeFileSync(path.join(OUT, "samples-log-hotel.txt"), log.join("\n") + "\nERROR " + e.message + "\n"); process.exit(1); });
