// Rehearsal 1D: prints every new H2b PDF from the combined copy into out/pdf1d (originals; the copy is a rehearsal copy)
const L = require("./lib"); const fs = require("fs"); const path = require("path");
const OUT = path.join(__dirname, "out", "pdf1d");
async function pdf(p, name) {
  const r = await fetch(`${L.API}${p}`, { method: "POST", headers: { "content-type": "application/json", Authorization: `Bearer ${L.toks.A}` }, body: "{}" });
  const buf = Buffer.from(await r.arrayBuffer()); console.log(r.status, name, r.status === 200 ? `${buf.length} bytes` : buf.toString().slice(0, 200));
  if (r.status === 200) fs.writeFileSync(path.join(OUT, name + ".pdf"), buf);
}
(async () => {
  await L.start("2027-05-16T05:00:00Z"); await L.logins();
  await pdf("/hotel/platform-settlements/1/print", "SD-ST-1-airbnb-usd-net");
  await pdf("/hotel/platform-settlements/2/print", "SD-ST-2-royal-mountain");
  await pdf("/hotel/commissions/1/print", "SD-CP-1-usd-third-party");
  await pdf("/hotel/device-settlements/1/print", "SD-DS-1-nabil-pos-with-cafe");
  await pdf("/hotel/device-settlements/2/print", "SD-DS-2-nabil-qr");
  await pdf("/hotel/reservations/5/statement", "statement-guest-A");
  await pdf("/hotel/reservations/7/statement", "statement-guest-C-usd");
  L.stop();
})().catch(e => { console.error(e); L.stop(); });
