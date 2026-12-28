// The demo dry run of docs/design/vat-return-and-fees.md 6.2 part A (recording a return, correcting its record, voiding it).
// The demo copy only, never production: it stops unless the API answers demo: true. It works on Mangsir 2083, the first
// return (9 to 15 Dec 2026, due 9 Jan 2027), and needs a demo where that month is not filed: run scripts/demo/reset.sh first.
//   DEMO_API=http://localhost:3100/api DEMO_ADMIN_PASSWORD=... node scripts/demo/vat-return-dry-run.mjs
// The same steps run in the API tests (__tests__/vatFilingStatus.test.ts).
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

const MANGSIR = { year: 2083, month: 8 }, POUSH = { year: 2083, month: 9 };
const FIGURES = ["output", "input", "creditIn", "payable", "carryOut"];

// call(who, method, path, body) -> { status, body }; who is "admin" or "acct". Throws on the first thing that is not as expected.
export async function dryRunPartA(call, say = () => {}) {
  const check = (what, got, want) => {
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
    say(`ok  ${what}`);
  };
  const ask = async (who, method, path, body, status = 201) => {
    const r = await call(who, method, path, body);
    if (r.status !== status) throw new Error(`${method} ${path} as ${who}: expected ${status}, got ${r.status} ${JSON.stringify(r.body)}`);
    return r.body;
  };
  const ret = m => ask("acct", "GET", `/hotel/books/vat-return?year=${m.year}&month=${m.month}`, undefined, 200);
  const figures = r => FIGURES.map(k => r.summary[k]);
  const paper = (paperNo, invoiceDate, taxable) => ask("acct", "POST", "/hotel/books/paper-invoices", { paperNo, invoiceDate, buyerName: "Dry Run Buyer (demo)", taxable, vat: taxable * 0.13 });
  const bill = (billNo, billDate, amount) => ask("acct", "POST", "/hotel/books/purchases", { kind: "bill", origin: "local", supplierName: "Dry Run Supplier (demo)", supplierPan: "600000009", billNo, billDate, lines: [{ description: "Bed linen (demo)", kind: "goods", amount, vat: amount * 0.13 }] });
  const file = (ackNo, amountPaid) => ask("acct", "POST", "/hotel/books/vat-return/file", { ...MANGSIR, filedOn: "2026-12-28", ackNo, amountPaid, datePaid: "2026-12-28", paidFrom: "nabil" });

  const start = await ret(MANGSIR);
  if (start.filed) throw new Error("Mangsir 2083 is already filed here: reset the demo first (scripts/demo/reset.sh).");
  check("Mangsir 2083 is the first return: 9 to 15 Dec 2026, due 9 Jan 2027", [start.from, start.to, start.due.day], ["2026-12-09", "2026-12-15", "2027-01-09"]);

  say("1. two paper invoices and one VAT bill dated in Mangsir");
  await paper("DRY-1", "2026-12-10", 10000); await paper("DRY-2", "2026-12-14", 5000);
  await bill("DRY-B1", "2026-12-11", 3000);
  const open = await ret(MANGSIR);
  check("output 1,950, input 390, payable 1,560", figures(open), [1950, 390, 0, 1560, 0]);

  say("2. file with a wrong acknowledgement number, then correct the record");
  await file("WRONG-ACK", 1560);
  const filed = await ret(MANGSIR), poush = await ret(POUSH);
  const fixed = await ask("acct", "POST", `/hotel/books/vat-return/filings/${filed.filed.id}/correct`, { filedOn: "2026-12-28", ackNo: "ACK-2083-08", amountPaid: 1560, datePaid: "2026-12-28", paidFrom: "nabil", reason: "Acknowledgement number mistyped (dry run)" }, 200);
  check("only the acknowledgement changed", fixed.changes, ["acknowledgement WRONG-ACK to ACK-2083-08"]);
  const after = await ret(MANGSIR);
  check("the acknowledgement is the right one", after.filed.ackNo, "ACK-2083-08");
  check("the figures and the frozen totals did not move", [figures(after), after.totals], [figures(filed), filed.totals]);
  check("nor did the credit into Poush", figures(await ret(POUSH)), figures(poush));

  say("3. a missed Mangsir bill");
  const late = await bill("DRY-B2", "2026-12-13", 1000);
  check("it is claimed in Poush, marked late", [late.claimMonth, late.claimLate], ["Poush 2083", true]);

  say("4. void Mangsir, enter a paper invoice for it, file again");
  const id = after.filed.id, reason = "Filed too early (dry run)";
  await ask("acct", "POST", `/hotel/books/vat-return/filings/${id}/void`, { reason }, 403); say("ok  the accountant is refused");
  await ask("admin", "POST", `/hotel/books/vat-return/filings/${id}/void`, { reason }, 200); say("ok  the admin voids it");
  await paper("DRY-3", "2026-12-12", 1000);
  const again = await ret(MANGSIR);
  check("the month is open with the new invoice; the late bill stays in Poush", [again.filed, figures(again)], [null, [2080, 390, 0, 1690, 0]]);
  await file("ACK-2083-08B", 1690);

  say("5. the list of months");
  const p = (await ask("acct", "GET", "/hotel/books/vat-return/periods", undefined, 200)).periods.find(x => x.year === 2083 && x.month === 8);
  check("Mangsir: one filed", [p.status, p.filing.ackNo, p.payable], ["filed", "ACK-2083-08B", 1690]);
  check("two voided, each with its reason", p.voided.map(v => [v.ackNo, v.corrected, v.voidReason]), [["ACK-2083-08", false, reason], ["WRONG-ACK", true, "Acknowledgement number mistyped (dry run)"]]);
}

async function main() {
  const api = process.env.DEMO_API ?? "http://localhost:3100/api", password = process.env.DEMO_ADMIN_PASSWORD ?? "";
  const send = async (token, method, path, body) => {
    const r = await fetch(api + path, { method, signal: AbortSignal.timeout(30000), headers: { "content-type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  if ((await send(null, "GET", "/healthz")).body?.demo !== true) throw new Error(`REFUSED: the API at ${api} is not in DEMO_MODE.`);
  const login = async (username, pw) => { const r = await send(null, "POST", "/auth/login", { username, password: pw }); if (!r.body?.token) throw new Error(`could not sign in as ${username}: HTTP ${r.status}`); return r.body.token; };
  const admin = await login("demo_admin", password);
  // its own accountant login, removed at the end (the seed's has a random password)
  const username = `dryrun_${Date.now().toString(36)}`, pw = randomBytes(12).toString("base64url");
  const made = await send(admin, "POST", "/auth/users", { username, password: pw, role: "accountant" });
  if (made.status >= 300) throw new Error(`could not make the login ${username}: HTTP ${made.status}`);
  try {
    const tokens = { admin, acct: await login(username, pw) };
    await dryRunPartA((who, method, path, body) => send(tokens[who], method, path, body), console.log);
    console.log("DRY RUN PART A PASSED");
  } finally {
    const gone = await send(admin, "DELETE", `/auth/users/${made.body.id ?? made.body.user?.id}`);
    if (gone.status >= 300) console.log(`note: remove the login ${username} on Users (HTTP ${gone.status})`);
  }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch(e => { console.error("DRY RUN FAILED:", e.message); process.exit(1); });
