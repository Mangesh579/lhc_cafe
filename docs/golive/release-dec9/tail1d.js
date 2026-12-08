// 1D: the end of 1C after the month-end cash check stopped Magh (the 20 Jan drawer left open by the 1B driver, Rs 226 in it):
// the accountant is refused, the admin closes each month with the reason, in order, and each VAT return is filed.
const L = require("./lib"); const fs = require("fs"); const { call } = L;
const LOG = __dirname + `/out-1c-${process.env.DB}.log`;
const say = (...a) => { const s = a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" "); fs.appendFileSync(LOG, s + "\n"); console.log(s.slice(0, 600)); };
async function ok(who, m, p, b, what) { const r = await call(who, m, p, b); say(r.s < 400 ? "ok  " : "FAIL", r.s, what, r.s >= 400 ? JSON.stringify(r.b).slice(0, 300) : ""); return r.b; }
(async () => {
  say("==== 1D tail of 1C");
  await L.start("2027-04-18T04:00:00Z"); await L.logins();
  await ok("AC", "POST", "/gl/months/2083/10/close", { note: "Rehearsal 1D" }, "the accountant tries Magh: refused (cash difference 226) - expected");
  const why = "Rs 226 is a cash bill of 20 Jan left in that day's drawer, which was never closed; the cash is in the box";
  for (const [m, name] of [[10, "Magh"], [11, "Falgun"], [12, "Chaitra"]]) {
    await ok("A", "POST", `/gl/months/2083/${m}/close`, { note: why }, `the admin closes ${name} with the reason`);
    say(`  VAT return ${name}:`, JSON.stringify((await call("AC", "GET", `/reports/vat-return?month=2083-${m}`)).b.summary ?? {}).slice(0, 300));
    await ok("AC", "POST", "/tax-payments", { kind: "vat_payment", month: `2083-${m}`, paymentDate: "2027-04-18", bankAccount: "nabil" }, `${name} VAT return filed`);
  }
  L.stop();
})().catch(e => { say("CRASH", String(e)); L.stop(); });
