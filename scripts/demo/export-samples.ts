// DEMO_MODE (owner, 2026-12-15): the Schedule 3 samples from the demo database, right after scripts/demo/reset.sh.
//   docs/ird/samples/demo/sample-invoices.xlsx   the 20 sample invoices (one sheet of invoices, one of their lines) for the pen drive
//   docs/ird/samples/demo/*.pdf                  the print set: an original (Tax Invoice and Invoice copies), Copy of Original (1)
//                                                and (2), a credit invoice, a discount, a counter sale, a cancelled bill, the
//                                                credit notes, the Sales Book (Details of Sales) and the audit trail
// Prints go through the demo API, so each one is in the print log like a real print. Run once per reset: an original
// prints only once. Refuses unless the database is sulimhadesk_demo and the API is in demo mode.
//   DATABASE_URL=... DEMO_API=http://localhost:3100/api DEMO_ADMIN_PASSWORD=... pnpm --dir scripts exec tsx demo/export-samples.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const apiRequire = createRequire(join(ROOT, "artifacts", "api-server", "package.json"));
const pg = apiRequire("pg"), ExcelJS = apiRequire("exceljs");
const API = process.env.DEMO_API ?? "http://localhost:3100/api";
const OUT = join(ROOT, "docs", "ird", "samples", "demo");
const file = (no: string) => no.replace(/\//g, "-");

async function call(tok: string | null, method: string, path: string, body?: unknown) {
  const r = await fetch(API + path, { method, headers: { "content-type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const type = r.headers.get("content-type") ?? "";
  const out = { status: r.status, body: type.includes("json") ? await r.json() : Buffer.from(await r.arrayBuffer()) } as { status: number; body: any };
  if (out.status >= 300) throw new Error(`${method} ${path}: HTTP ${out.status} ${JSON.stringify(out.body).slice(0, 300)}`);
  return out.body;
}

async function main() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
  const q = async (sql: string, args: unknown[] = []) => (await pool.query(sql, args)).rows;
  const [{ name }] = await q("SELECT current_database() AS name");
  if (name !== "sulimhadesk_demo") throw new Error(`REFUSED: DATABASE_URL is "${name}", not sulimhadesk_demo.`);
  if ((await call(null, "GET", "/healthz")).demo !== true) throw new Error(`REFUSED: the API at ${API} is not in DEMO_MODE.`);
  const tok = (await call(null, "POST", "/auth/login", { username: "demo_admin", password: process.env.DEMO_ADMIN_PASSWORD ?? "" })).token;
  mkdirSync(OUT, { recursive: true });
  const save = (n: string, b: Buffer) => { writeFileSync(join(OUT, n), b); console.log("saved", n, b.length, "bytes"); };

  const inv = await q(`SELECT i.id, i.invoice_no, i.invoice_date::text AS day, i.buyer_name, i.buyer_pan, i.net, i.vat, i.total, i.reservation_id,
      (SELECT count(*)::int FROM hotel_print_log g WHERE g.doc_type = 'invoice' AND g.doc_id = i.id) AS prints,
      COALESCE((SELECT SUM(n.total) FROM hotel_credit_notes n WHERE n.invoice_id = i.id), 0) AS credited,
      EXISTS (SELECT 1 FROM hotel_invoice_lines l WHERE l.invoice_id = i.id AND l.kind = 'night') AS room,
      EXISTS (SELECT 1 FROM hotel_invoice_lines l WHERE l.invoice_id = i.id AND l.amount < 0) AS discounted
    FROM hotel_invoices i ORDER BY i.id`);
  if (inv.length !== 20) throw new Error(`expected the seed's 20 invoices, found ${inv.length}`);
  const by = (f: (i: any) => boolean, what: string) => { const i = inv.find(f); if (!i) throw new Error(`no ${what}`); return i; };
  const bank = by(i => /Buyer 08/.test(i.buyer_name), "bank-transfer invoice"), credit = by(i => /Buyer 04/.test(i.buyer_name), "credit invoice");
  const disc = by(i => i.discounted, "discount invoice"), counter = by(i => i.reservation_id == null, "counter sale");
  const cancelled = by(i => Number(i.credited) >= Number(i.total) - 0.005, "invoice credited in full");
  if ([bank, credit, disc, counter, cancelled].some(i => i.prints > 0)) throw new Error("These samples were printed already: run reset.sh again first.");
  const print = (i: any, reason?: string) => call(tok, "POST", `/hotel/invoices/${i.id}/print`, reason ? { reason } : {});

  save(`01-tax-invoice-original-two-copies-${file(bank.invoice_no)}.pdf`, await print(bank));
  save(`02-copy-of-original-1-${file(bank.invoice_no)}.pdf`, await print(bank, "Copy for the guest (demo)"));
  save(`03-copy-of-original-2-${file(bank.invoice_no)}.pdf`, await print(bank, "Second copy for the company file (demo)"));
  save(`04-credit-invoice-nothing-paid-${file(credit.invoice_no)}.pdf`, await print(credit));
  save(`05-extras-invoice-with-discount-${file(disc.invoice_no)}.pdf`, await print(disc));
  save(`06-counter-sale-${file(counter.invoice_no)}.pdf`, await print(counter));
  save(`07-cancelled-by-credit-note-${file(cancelled.invoice_no)}.pdf`, await print(cancelled));
  for (const [k, n] of (await q("SELECT id, note_no FROM hotel_credit_notes ORDER BY id")).entries())
    save(`08${"ab"[k] ?? k}-credit-note-${file(n.note_no)}.pdf`, await call(tok, "POST", `/hotel/credit-notes/${n.id}/print`, {}));
  const day = inv[0].day, last = inv[inv.length - 1].day;
  save("09-sales-book-details-of-sales.pdf", await call(tok, "GET", `/reports/export/hotel-sales-register?from=${day}&to=${last}&format=pdf`));
  save("09-sales-book-details-of-sales.xlsx", await call(tok, "GET", `/reports/export/hotel-sales-register?from=${day}&to=${last}&format=xlsx`));
  save("10-audit-trail.pdf", await call(tok, "GET", `/reports/export/sulimha-audit-trail?from=${day}&to=${last}&format=pdf`));

  // the 20 invoices for the pen drive: one row per invoice, and every line with its serial number
  const lines = await q(`SELECT i.invoice_no, l.kind, l.description, l.quantity, l.amount, l.net, l.vat FROM hotel_invoice_lines l JOIN hotel_invoices i ON i.id = l.invoice_id ORDER BY i.id, l.id`);
  const modes = await q(`SELECT i.invoice_no, string_agg(DISTINCT p.mode, ', ') AS modes FROM hotel_invoices i
      JOIN hotel_payments p ON p.status = 'active' AND p.kind IN ('deposit','payment') AND (p.invoice_id = i.id OR (i.reservation_id IS NOT NULL AND p.reservation_id = i.reservation_id)) GROUP BY i.invoice_no`);
  const modeOf = new Map(modes.map((m: any) => [m.invoice_no, m.modes]));
  const wb = new ExcelJS.Workbook();
  wb.creator = "SulimhaDesk (demo)";
  const head = (ws: any, cols: [string, number][]) => {
    ws.addRow(["SAMPLE – NOT A TAX DOCUMENT. Sulimha Durbar, PAN/VAT 108826304. Fictional buyers, made on the demo database."]).font = { bold: true, color: { argb: "FFB91C1C" } };
    ws.addRow([]);
    const h = ws.addRow(cols.map(c => c[0])); h.font = { bold: true };
    cols.forEach((c, i) => { ws.getColumn(i + 1).width = c[1]; });
  };
  const money = '#,##0.00;(#,##0.00);"-"';
  const a = wb.addWorksheet("Invoices");
  head(a, [["Invoice no.", 22], ["Invoice issue date (AD)", 14], ["Buyer", 30], ["Buyer PAN", 12], ["Method of payment", 22], ["Taxable amount", 14], ["VAT 13%", 12], ["Total", 14], ["Credited", 12]]);
  for (const i of inv) { const r = a.addRow([i.invoice_no, i.day, i.buyer_name, i.buyer_pan, modeOf.get(i.invoice_no) ?? "credit", Number(i.net), Number(i.vat), Number(i.total), Number(i.credited)]); [6, 7, 8, 9].forEach(c => { r.getCell(c).numFmt = money; }); }
  const b = wb.addWorksheet("Lines");
  head(b, [["Invoice no.", 22], ["S.No", 6], ["Kind", 10], ["Description", 40], ["Qty", 6], ["Amount", 14], ["Taxable", 14], ["VAT", 12]]);
  let n = 0, prev = "";
  for (const l of lines) { n = l.invoice_no === prev ? n + 1 : 1; prev = l.invoice_no; const r = b.addRow([l.invoice_no, n, l.kind, l.description, Number(l.quantity), Number(l.amount), Number(l.net), Number(l.vat)]); [6, 7, 8].forEach(c => { r.getCell(c).numFmt = money; }); }
  save("sample-invoices.xlsx", Buffer.from(await wb.xlsx.writeBuffer()));
  await pool.end();
}

main().catch(e => { console.error("EXPORT FAILED:", e.message); process.exit(1); });
