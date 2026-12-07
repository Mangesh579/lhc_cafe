// Rehearsal 1D: every LHC view, read-only, at one fixed app clock, written to argv[2]. Run against the main-only copy and
// the main + H2b copy after the same steps; the two files must be the same (apart from fields only H2b adds, listed by
// the diff). Usage: DB=... PORT=... DIST=... node lhcsnap1d.js out.json
const L = require("./lib"); const fs = require("fs");
(async () => {
  await L.start("2027-05-20T04:00:00Z"); await L.logins();
  const f = "2026-11-17", t = "2027-05-15", q = `from=${f}&to=${t}`;
  const months = ["2083-08", "2083-09", "2083-10", "2083-11", "2083-12", "2084-01"];
  const days = ["2026-12-02", "2026-12-17", "2027-01-21", "2027-01-22", "2027-02-20", "2027-05-11", "2027-05-12", "2027-05-13", "2027-05-14"];
  const paths = [
    `/reports/trial-balance?to=${t}&hideZero=false`, `/reports/trial-balance?${q}&hideZero=false`, `/gl/trial-balance?to=${t}`, `/reports/profit-loss?${q}&compare=none`,
    `/reports/balance-sheet?at=${t}&compare=none`, `/reports/advance-course-fees?at=${t}`, `/gl/days`, `/gl/months`, `/reports/day-book?${q}`,
    ...["1100", "1200", "1210"].map(a => `/reports/book/${a}?${q}`), ...["1250", "1260", "1270", "1280", "1300", "2100", "2200", "2250", "4000", "4010", "4020", "4900", "7000"].map(a => `/reports/ledger/${a}?${q}`),
    `/gl/journals?${q}`, `/gl/accounts`, `/gl/opening`, `/reports/customers?${q}`, `/reports/suppliers?${q}`, `/reports/audit-trail?${q}`,
    ...months.flatMap(m => [`/reports/vat-return?month=${m}`, `/reports/tds-payable?month=${m}`, `/payroll/register?month=${m}`]),
    ...months.map(m => `/gl/months/${m.slice(0, 4)}/${Number(m.slice(5))}`),
    ...days.map(d => `/gl/days/${d}`), ...days.map(d => `/cash/day?date=${d}`),
    `/settlements?from=${f}&to=${t}`, `/receivables/aging`, `/receivables/customers`, `/reports/sales-register?${q}`, `/reports/purchase-register?${q}`,
    `/reports/tds-receivable?${q}`, `/tax-payments`, `/owner/summary`,
  ];
  const out = {};
  for (const p of paths) { const r = await L.call("A", "GET", p); out[p] = { status: r.s, body: r.b }; }
  const s = JSON.stringify(out, (k, v) => (["today", "todayBs", "generatedAt", "now", "asOf", "at", "refreshedAt"].includes(k) && typeof v === "string" && /T\d\d:/.test(v) ? "<time>" : v), 1);
  fs.writeFileSync(process.argv[2], s);
  console.log("saved", Object.keys(out).length, "views;", Object.entries(out).filter(([, v]) => v.status !== 200).map(([k, v]) => `${k} ${v.status}`).join(", ") || "all 200");
  L.stop();
})().catch(e => { console.error(e); L.stop(); });
