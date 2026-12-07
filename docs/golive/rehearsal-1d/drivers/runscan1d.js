// Whole-app scan on a copy: starts the API (DB, DIST) on port 3000 at a fixed clock, runs e2e/scan-reh.js per role,
// then copies the findings to out/scan-<label>/. Usage: DB=... DIST=... PORT=3000 node runscan1d.js <label> <clock ISO> role...
const L = require("./lib"); const { execSync } = require("child_process"); const fs = require("fs"); const path = require("path");
(async () => {
  const [label, clock, ...roles] = process.argv.slice(2);
  await L.start(clock);
  const src = path.join(__dirname, "..", "reh", "out", "scan"), dst = path.join(__dirname, "out", `scan-${label}`);
  fs.mkdirSync(dst, { recursive: true });
  for (const r of roles) {
    try { execSync(`node scan-reh.js ${r}`, { cwd: path.join(__dirname, "..", "e2e"), maxBuffer: 1e8 }); } catch (e) { console.log(r, "scan error", String(e.stderr).slice(0, 300)); }
    const f = path.join(src, `findings-${r}.txt`);
    const txt = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "(no file)";
    fs.writeFileSync(path.join(dst, `findings-${r}.txt`), txt);
    const issues = txt.split("\n").filter(l => l && !/ menu: /.test(l));
    console.log(`${label} ${r}: ${issues.length} finding(s)`); for (const i of issues.slice(0, 15)) console.log("  ", i.slice(0, 260));
  }
  L.stop();
})().catch(e => { console.error(e); L.stop(); });
