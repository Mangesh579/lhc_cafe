// Run from a folder with playwright-core installed, against the LOCAL test copy (API :3000, web :5173). mask.json: names, phones, emails to mask (made with psql; never committed).
// IRD pack, Part 4: samples 1-11 from the LOCAL TEST COPY (prodcopy on port 5544), never the server.
// Café bills come from the app's own print code (taxInvoice.ts, CreditNoteDialog printNote, DebitNotes printDebitNote),
// captured at print time; reports and hotel documents come from the API's own PDF/Excel exports.
// Every record used is test data: buyers "Sample ...", reasons "(sample)", users qa_*. Each café print gets a TEST DATA banner.
const { chromium } = require("playwright-core"); const path = require("path"); const fs = require("fs");
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const API = "http://localhost:3000/api", WEB = "http://localhost:5173";
const log = []; const say = (...a) => { const s = a.join(" "); log.push(s); console.log(s); };
const BANNER = `<div style="font-family:Arial,sans-serif;font-size:10px;font-weight:bold;text-align:center;border:2px dashed #c00;color:#c00;padding:3px;margin:2mm 3mm;">SAMPLE · TEST DATA · local test copy, not a real sale</div>`;

async function login(u, p) { const r = await fetch(API + "/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username: u, password: p }) }); return (await r.json()).token; }
const call = async (tok, method, p, body) => {
  const r = await fetch(API + p, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tok}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) };
};
const save = (name, buf) => { fs.writeFileSync(path.join(OUT, name), buf); say("saved", name, buf.length, "bytes"); };

(async () => {
  const admin = await login("qa_admin", "QaAdmin#2026"), acct = await login("qa_accountant", "Password#1");
  const from = "2026-12-02", to = "2026-12-03";

  // ── hotel set (11): a new SD invoice on a sample stay, its original print, a credit note, a reprint of an older invoice ──
  let hinv = await call(admin, "POST", "/hotel/reservations/3/invoice", { buyerName: "Sample Guest (H2a check)" });
  say("hotel invoice on reservation 3:", hinv.status, hinv.body.invoiceNo ?? hinv.body.error);
  if (hinv.status === 200) {
    const id = hinv.body.id;
    const orig = await call(admin, "POST", `/hotel/invoices/${id}/print`, {});
    if (orig.status === 200) save(`11a-hotel-invoice-${hinv.body.invoiceNo.replace(/\//g, "-")}.pdf`, orig.body);
    const line = hinv.body.lines?.[0];
    const cn = await call(acct, "POST", `/hotel/invoices/${id}/credit-notes`, { reason: "Room night discount agreed at check-out (sample)", lines: [{ lineId: line.id, amount: Math.min(500, line.amount) }] });
    say("hotel credit note:", cn.status, cn.body.noteNo ?? cn.body.error);
    if (cn.status === 201) { const p = await call(admin, "POST", `/hotel/credit-notes/${cn.body.id}/print`, {}); if (p.status === 200) save(`11b-hotel-credit-note-${cn.body.noteNo.replace(/\//g, "-")}.pdf`, p.body); }
  }
  const re = await call(admin, "POST", "/hotel/invoices/1/print", { reason: "IRD sample: reprint (test data)" });
  if (re.status === 200) save("11c-hotel-invoice-reprint-SD-2083-84-00001.pdf", re.body); else say("hotel reprint:", re.status, re.body.error);
  for (const f of ["pdf", "xlsx"]) { const r = await call(acct, "GET", `/reports/export/hotel-sales-register?from=${from}&to=${to}&format=${f}`); if (r.status === 200) save(`11d-hotel-sales-register.${f}`, r.body); else say("hotel register", f, r.status, r.body.error); }

  // ── café bills (1-6), from the app's own print code ──
  const b = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => {
    window.__captured = [];
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
      if (n.tagName === "IFRAME") n.contentWindow.print = () => window.__captured.push(n.contentDocument.documentElement.outerHTML);
    }))).observe(document, { childList: true, subtree: true });
  });
  const p = await ctx.newPage();
  await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', "qa_admin"); await p.fill('input[placeholder="Enter your password"]', "QaAdmin#2026");
  await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login"));
  const orders = (await call(admin, "GET", `/orders?date=${from}`)).body;
  const byId = id => orders.find(o => o.id === id);
  const capture = async (fn, arg) => { await p.evaluate(() => { window.__captured = []; }); await p.evaluate(fn, arg); await p.waitForFunction(() => window.__captured.length > 0, null, { timeout: 8000 }); return p.evaluate(() => window.__captured[0]); };
  const toPdf = async (html, name) => {
    const q = await ctx.newPage();
    await q.setContent(html.replace(/<body([^>]*)>/, `<body$1>${BANNER}`), { waitUntil: "load" });
    const h = await q.evaluate(() => Math.ceil(document.documentElement.scrollHeight * 0.8) + 40);
    save(name, await q.pdf({ width: "80mm", height: `${h}px`, printBackground: true })); await q.close();
  };
  const build = (opts) => async ({ order, opts }) => {
    const { buildTaxInvoiceHtml } = await import("/src/lib/taxInvoice.ts"); const { printReceiptHtml } = await import("/src/lib/kot.ts");
    printReceiptHtml(buildTaxInvoiceHtml(order, opts));
  };
  const tax = async (order, opts) => capture(async ({ order, opts }) => {
    const { buildTaxInvoiceHtml } = await import("/src/lib/taxInvoice.ts"); const { printReceiptHtml } = await import("/src/lib/kot.ts");
    printReceiptHtml(buildTaxInvoiceHtml(order, opts));
  }, { order, opts });

  const full = byId(396), abbr = byId(398), cancelled = byId(411);
  await toPdf(await tax(full, {}), `1-tax-invoice-${full.taxInvoiceNo.replace(/\//g, "-")}.pdf`);
  await toPdf(await tax(abbr, {}), `2-abbreviated-tax-invoice-${abbr.taxInvoiceNo.replace(/\//g, "-")}.pdf`);
  const r1 = await call(admin, "POST", `/orders/${full.id}/print-log`, { billType: "vat", reason: "IRD sample: guest asked for a copy (test data)" });
  say("reprint logged:", r1.status, JSON.stringify(r1.body));
  await toPdf(await tax(full, { reprint: true, copyNo: r1.body.copyNo }), `3-reprint-${full.taxInvoiceNo.replace(/\//g, "-")}-copy-${r1.body.copyNo}.pdf`);
  const r2 = await call(admin, "POST", `/orders/${cancelled.id}/print-log`, { billType: "vat", reason: "IRD sample: cancelled bill for the file (test data)" });
  const cancelNote = (cancelled.creditNoteList ?? []).find(n => n.kind === "cancel" || n.kind === "reissue") ?? null;
  await toPdf(await tax(cancelled, { reprint: true, copyNo: r2.body.copyNo, cancelledBy: cancelNote }), `4-cancelled-bill-${cancelled.taxInvoiceNo.replace(/\//g, "-")}.pdf`);
  const cns = (await call(acct, "GET", "/credit-notes")).body;
  const cn = (Array.isArray(cns) ? cns : cns.notes ?? []).find(n => n.noteNo === "CN-2083/84-00002");
  if (cn) await toPdf(await capture(async n => { const m = await import("/src/components/CreditNoteDialog.tsx"); m.printNote(n); }, cn), "5-credit-note-CN-2083-84-00002.pdf"); else say("credit note not found");
  const dn = (await call(acct, "GET", "/debit-notes/1")).body;
  if (dn?.noteNo) await toPdf(await capture(async n => { const m = await import("/src/components/DebitNotes.tsx"); m.printDebitNote(n); }, dn), "6-debit-note-DN-2083-84-00001.pdf"); else say("debit note:", JSON.stringify(dn).slice(0, 200));
  await b.close();

  // ── registers (7-9) and the invoice Excel (10), after the reprints so the audit trail shows them ──
  for (const [n, rep, f] of [["7-sales-register", "sales-register", "pdf"], ["8-purchase-register", "purchase-register", "pdf"], ["9-audit-trail", "audit-trail", "pdf"], ["10-sample-invoices-sales-register", "sales-register", "xlsx"]]) {
    const r = await call(acct, "GET", `/reports/export/${rep}?from=${from}&to=${to}&format=${f}`);
    if (r.status === 200) save(`${n}.${f}`, r.body); else say(rep, f, r.status, JSON.stringify(r.body));
  }
  fs.writeFileSync(path.join(OUT, "samples-log.txt"), log.join("\n") + "\n");
})().catch(e => { console.error(e); process.exit(1); });
