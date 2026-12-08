// hotel-invoice-layout: a tax invoice (NPR and a USD booking), a credit note and a receipt printed from the real API on a
// throwaway copy, saved as PDFs to out/inv/. Usage: DB=invshot PORT=3004 DIST=dist-inv node invshot.js
const L = require("./lib"); const fs = require("fs"); const path = require("path"); const { call } = L;
const OUT = path.join(__dirname, "out", "inv"); fs.mkdirSync(OUT, { recursive: true });
const log = (...a) => console.log(a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 400));
const okb = (r, what) => { log(r.s < 400 ? "ok  " : "FAIL", r.s, what, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : ""); return r.b; };
async function pdf(p, body, name) {
  const r = await fetch(`${L.API}${p}`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${L.toks.A}` }, body: JSON.stringify(body ?? {}) });
  const buf = Buffer.from(await r.arrayBuffer()); log(r.status === 200 ? "ok  " : "FAIL", r.status, `print ${name}`, r.status !== 200 ? buf.toString().slice(0, 200) : `${buf.length} bytes`);
  if (r.status === 200) fs.writeFileSync(path.join(OUT, name + ".pdf"), buf);
}
(async () => {
  const D = "2026-12-20", D2 = "2026-12-22";
  await L.start(`${D}T05:00:00Z`); await L.logins();
  okb(await call("A", "PATCH", "/hotel/settings", { sulimhaVatEnabled: true, sulimhaVatStartDate: D, confirm: "SWITCH ON VAT" }), "Sulimha's VAT switched on from today");
  okb(await call("AC", "POST", "/hotel/fx", { day: D, sell: 136.25, reason: "render: NRB offline" }), "USD rate");
  const setup = (await call("A", "GET", "/hotel/setup")).b;
  const room = n => setup.rooms.find(r => String(r.name).trim() === n)?.id;
  const chan = c => setup.channels.find(x => x.code === c);
  const a = okb(await call("A", "POST", "/hotel/reservations", { tableId: room("301"), guestName: "Ms Anjali Shrestha-Pradhanang", arrival: D, departure: D2, adults: 2, rate: 6500, channelId: chan("booking")?.id, bookingRef: "BK-778812345" }), "booking A (NPR, 2 nights)");
  const u = okb(await call("A", "POST", "/hotel/reservations", { tableId: room("402"), guestName: "Mr Oliver Bennett", arrival: D, departure: D2, adults: 2, rate: 85, currency: "USD", nationality: "United Kingdom", idType: "passport", idNo: "GB7654321" }), "booking U (USD, 2 nights)");
  for (const r of [a, u]) okb(await call("REC", "POST", `/hotel/reservations/${r?.id}/check-in`, r === u ? { nationality: "United Kingdom", idType: "passport", idNo: "GB7654321" } : {}), "check-in");
  const pay = okb(await call("REC", "POST", `/hotel/reservations/${a?.id}/payments`, { kind: "deposit", mode: "nabil_pos", amount: 5000 }), "deposit 5,000 on Sulimha's Nabil POS");
  L.stop(); await L.start(`${D2}T05:00:00Z`); await L.logins();
  const ia = okb(await call("REC", "POST", `/hotel/reservations/${a?.id}/invoice`, { buyerName: "Ms Anjali Shrestha-Pradhanang" }), "tax invoice A");
  const iu = okb(await call("REC", "POST", `/hotel/reservations/${u?.id}/invoice`, { buyerName: "Mr Oliver Bennett" }), "tax invoice U (USD booking)");
  const lines = (await call("AC", "GET", `/hotel/invoices/${ia?.id}`)).b?.lines ?? [];
  const cn = okb(await call("AC", "POST", `/hotel/invoices/${ia?.id}/credit-notes`, { reason: "Air conditioning not working on the first night: part refund agreed", lines: [{ lineId: lines[0]?.id, amount: 1500 }] }), "credit note on A");
  const rc = okb(await call("REC", "POST", `/hotel/reservations/${a?.id}/payments`, { kind: "payment", mode: "cash", amount: 6500 }), "payment 6,500 cash (receipt)");
  await pdf(`/hotel/invoices/${ia?.id}/print`, {}, "tax-invoice-npr");
  await pdf(`/hotel/invoices/${iu?.id}/print`, {}, "tax-invoice-usd");
  await pdf(`/hotel/credit-notes/${cn?.id}/print`, {}, "credit-note");
  await pdf(`/hotel/payments/${rc?.id}/print`, {}, "receipt");
  await pdf(`/hotel/payments/${pay?.id}/print`, {}, "receipt-deposit");
  L.stop();
})().catch(e => { console.error(e); L.stop(); });
