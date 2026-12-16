// Fails when the web source has a relative "/api..." address that does not go through VITE_API_BASE (IRD Build 2, Part D).
// A relative /api is sent by vercel.json's rewrite to the production API, so on the demo site (its own VITE_API_BASE) it
// would reach production. Every call must be `${API_BASE}/api...` (or the generated client, whose base is set in main.tsx).
// Run: pnpm --filter @workspace/lhc-cafe run check:api-base (also part of typecheck).
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const ROOT = fileURLToPath(new URL("../src", import.meta.url));
const ALLOW = new Set([]); // "path:line" entries that may keep a relative /api, each with a reason; none today

// a quote or backtick directly before /api: "/api/x", '/api', `/api${p}`, href="/api..."; `${BASE}/api` is fine
const BAD = /(["'`])\/api(?=[/"'`$?]|$)/;
const stripComments = (line) => line.replace(/\/\*.*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/, "$1");

// self-check of the rule
for (const s of ['fetch("/api/x")', "fetch(`/api${p}`)", "href='/api/file'", 'window.open("/api")']) assert.ok(BAD.test(stripComments(s)), s);
for (const s of ["fetch(`${API_BASE}/api${p}`)", "// fetch('/api/x') in a comment", "/* '/api' */ x", 'const u = "/apiary"']) assert.ok(!BAD.test(stripComments(s)), s);

const files = [];
const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(tsx?|jsx?)$/.test(f)) files.push(p); } };
walk(ROOT);
const found = [];
for (const f of files) {
  readFileSync(f, "utf8").split("\n").forEach((line, i) => {
    const at = `${relative(ROOT, f).replace(/\\/g, "/")}:${i + 1}`;
    if (BAD.test(stripComments(line)) && !ALLOW.has(at)) found.push(`${at}: ${line.trim().slice(0, 140)}`);
  });
}
if (found.length) {
  console.error(`A relative /api address bypasses VITE_API_BASE (on the demo site it would reach production). Use \`\${API_BASE}/api...\`:\n${found.join("\n")}`);
  process.exit(1);
}
console.log(`check-api-base: ${files.length} files, no relative /api address.`);
