// 1D: the end of 1C after the month-end cash check stopped Magh (the 20 Jan drawer was left open by the 1B driver with a
// Rs 226 cash bill in it): the admin closes Magh with the reason, then the months close in order with their VAT returns.
const L = require("./lib"); const fs = require("fs"); const { call } = L;
const LOG = __dirname + `/out-1c-${process.env.DB}.log`;
const say = (...a) => { const s = a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" "); fs.appendFileSync(LOG, s + "\n"); console.log(s.slice(0, 600)); };
async function ok(who, m, p, b, what) { const r = await call(who, m, p, b); say(r.s < 400 ? "ok  " : "FAIL", r.s, what, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : ""); return r.b; }
(async () => {
  say("==== 1D tail of 1C (2)");
  await L.start("2027-04-18T04:00:00Z"); await L.logins();
  await ok("A", "POST", "/gl/months/2083/11/close", { note: "Rehearsal 1D: the same Rs 226 in the 20 Jan drawer" }, "close Falgun (admin, same reason)");
  say("  VAT return Falgun:", JSON.stringify((await call("AC", "GET", "/reports/vat-return?month=2083-11")).b.summary ?? {}).slice(0, 400));
  await ok("AC", "POST", "/tax-payments", { kind: "vat_payment", month: "2083-11", paymentDate: "2027-04-18", bankAccount: "nabil" }, "Falgun VAT return filed: payable less the credit carried from Magh");
  await ok("A", "POST", "/gl/months/2083/12/close", { note: "Rehearsal 1D: the same Rs 226 in the 20 Jan drawer" }, "close Chaitra (admin, same reason)");
  await ok("AC", "POST", "/tax-payments", { kind: "vat_payment", month: "2083-12", paymentDate: "2027-04-18", bankAccount: "nabil" }, "Chaitra VAT return filed");
  L.stop();
})().catch(e => { say("CRASH", String(e)); L.stop(); });
