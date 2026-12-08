// Compares two LHC snapshots (main alone vs main + H2b). Prints every difference by path. A key present only on the H2b
// side is listed apart ("added by H2b"), with its values, so a reader can see that it is new and what it holds.
// Usage: node compare1d.js main.json h2b.json
const fs = require("fs");
const [A, B] = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(f, "utf8")));
const diffs = [], added = new Map();
function walk(a, b, p) {
  if (a === b) return;
  if (a && b && typeof a === "object" && typeof b === "object" && Array.isArray(a) === Array.isArray(b)) {
    if (Array.isArray(a) && a.length !== b.length) { diffs.push(`${p}: ${a.length} items vs ${b.length}`); }
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!(k in a)) { const key = `${p.replace(/\[\d+\]/g, "[]")}.${k}`; const s = added.get(key) ?? new Set(); s.add(JSON.stringify(b[k]).slice(0, 60)); added.set(key, s); continue; }
      walk(a[k], b[k], `${p}${Array.isArray(a) ? `[${k}]` : `.${k}`}`);
    }
    return;
  }
  diffs.push(`${p}: ${JSON.stringify(a)?.slice(0, 120)}  vs  ${JSON.stringify(b)?.slice(0, 120)}`);
}
for (const k of new Set([...Object.keys(A), ...Object.keys(B)])) walk(A[k], B[k], k);
console.log(`views: ${Object.keys(A).length} vs ${Object.keys(B).length}; differences: ${diffs.length}; keys added by H2b: ${added.size}`);
for (const d of diffs.slice(0, 200)) console.log("DIFF", d);
for (const [k, v] of added) console.log("ADDED", k, "values:", [...v].slice(0, 5).join(" | "));
