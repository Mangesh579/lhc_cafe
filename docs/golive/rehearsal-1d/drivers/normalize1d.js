// Strips what differs between two copies run side by side but is not accounting content: database ids, entry and
// voucher numbers taken in a different order, wall-clock timestamps, who won a deliberate race, running balances
// within a day. Sorts lists so the same set compares equal. Usage: node normalize1d.js in.json out.json
const fs = require("fs");
const DROP = /^(id|entryId|entryNo|sourceId|reversesEntryId|reversedBy|createdAt|updatedAt|closedAt|postedAt|confirmedAt|voidedAt|paidAt|printedAt|postedBy|createdBy|closedBy|balance|runningBalance|lastEntryNo|entryIds|time|approvedAt)$/;
function norm(v) {
  if (Array.isArray(v)) return v.map(norm).map(x => [JSON.stringify(x), x]).sort((a, b) => a[0].localeCompare(b[0])).map(x => x[1]);
  if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v).sort()) if (!DROP.test(k)) o[k] = norm(v[k]); return o; }
  if (typeof v === "string" && /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d/.test(v)) return "<time>";
  if (typeof v === "string") return v.replace(/\b(ST|SJ|CM|CR|PY|PP|RV|CV|PV|JV|TX|TJ|FJ|FN|FD|SA|CO|AD|DN|PJ|FR)-\d{4}\/\d{2}-\d{5}\b/g, "$1-#").replace(/#\d+\b/g, "#n").replace(/order:\d+/g, "order:n");
  return v;
}
const j = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const at = Object.keys(j).find(k => k.startsWith("/reports/audit-trail"));
if (at && j[at].body?.lines) { const mig = j[at].body.lines.filter(l => /^migration/.test(l.user ?? "")); if (mig.length) console.log("audit rows written by migrations (kept apart):", JSON.stringify(mig.map(l => [l.day, l.action, l.detail]))); j[at].body.lines = j[at].body.lines.filter(l => !/^migration/.test(l.user ?? "")); j[at].body.count = j[at].body.lines.length; }
fs.writeFileSync(process.argv[3], JSON.stringify(norm(j), null, 1));
