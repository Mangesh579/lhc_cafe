// Pay-then-back check (fix-pay-back-load, owner 2026-12-28). Not part of any normal test run.
// After item-discounts, pressing Mark Paid on Active Orders saved the payment, then the page fell into "This page could not be
// loaded": the Pay dialog stays on screen while it closes, after the order is cleared, and the item-discount list read
// null.items. This pays one new order per case (cash, split, item + bill discount) as a supervisor and as staff, then checks
// the order is paid, Active Orders is still on screen, and no page error was thrown. Run it against the local DEMO copy
// only, never production: it adds a menu category, two items, two logins (scratch_sup, scratch_staff) and paid orders.
//
//   PLAYWRIGHT_CORE=<path to playwright-core>  UI_TOKEN=<an admin's token on the demo>
//   [UI_WEB=http://localhost:5173] [UI_API=http://localhost:3100/api] [UI_CASES=cash,split,disc] [UI_ROLES=supervisor,staff]
//   node tests/ui/pay-close.mjs
import { createRequire } from "node:module";
import { randomBytes } from "node:crypto";

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const WEB = process.env.UI_WEB || "http://localhost:5173";
const API = process.env.UI_API || "http://localhost:3100/api";
const ADMIN = process.env.UI_TOKEN;
if (!ADMIN) { console.error("Set UI_TOKEN to an admin's token on the demo."); process.exit(2); }
const CASES = (process.env.UI_CASES || "cash,split,disc").split(",");
const ROLES = (process.env.UI_ROLES || "supervisor,staff").split(",");
const PW = randomBytes(12).toString("base64url"); // the scratch logins' password: this run only, never printed

const call = async (tok, method, path, body) => {
  const r = await fetch(API + path, { method, headers: { "Content-Type": "application/json", ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { ok: r.ok, status: r.status, d: await r.json().catch(() => ({})) };
};
const must = async (what, p) => { const r = await p; if (!r.ok) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.d)}`); return r.d; };

const tokens = {};
const list = await must("users", call(ADMIN, "GET", "/auth/users"));
for (const role of ROLES) {
  const username = role === "supervisor" ? "scratch_sup" : `scratch_${role}`;
  const ex = (list.users ?? list).find(u => u.username === username);
  if (ex) await must(`reset ${username}`, call(ADMIN, "POST", `/auth/users/${ex.id}/reset-password`, { newPassword: PW }));
  else await must(`create ${username}`, call(ADMIN, "POST", "/auth/users", { username, password: PW, role }));
  tokens[role] = (await must(`login ${username}`, call(null, "POST", "/auth/login", { username, password: PW }))).token;
}
const menu = await must("menu", call(ADMIN, "GET", "/menu-items"));
let items = (Array.isArray(menu) ? menu : menu.items ?? []).filter(m => !m.retiredAt && m.isAvailable !== false).slice(0, 2);
if (items.length < 2) {
  const cat = await must("category", call(ADMIN, "POST", "/menu-categories", { name: "Pay check" }));
  items = [];
  for (const [name, price] of [["Pay check tea", 120], ["Pay check cake", 250]]) items.push(await must(name, call(ADMIN, "POST", "/menu-items", { name, price, categoryId: cat.id })));
}

const browser = await chromium.launch();
let failed = 0;
for (const role of ROLES) for (const kase of CASES) {
  const { id } = await must("order", call(tokens[role], "POST", "/orders", { items: items.map(m => ({ menuItemId: m.id, quantity: 2 })) }));
  const page = await browser.newPage({ viewport: { width: 1366, height: 900 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  page.on("console", m => { if (m.type() === "error" && /TypeError|Cannot read/.test(m.text())) errors.push(m.text().split("\n").find(l => /TypeError|Cannot read/.test(l))); });
  await page.goto(`${WEB}/login`);
  await page.evaluate(t => { localStorage.setItem("lhc_token", t); localStorage.setItem("lhc_update_dismissed", "1"); }, tokens[role]);
  await page.goto(`${WEB}/orders`);
  const card = page.locator("div.overflow-hidden").filter({ has: page.getByText(`#${id}`, { exact: true }) }).first(); // this order's card
  await card.waitFor({ timeout: 15000 });
  await card.getByRole("button", { name: /^Pay/ }).first().click();
  const dlg = page.getByRole("dialog");
  await dlg.waitFor();
  if (kase === "split") await dlg.getByText("Split payment").click(); // the first part starts at the whole bill
  if (kase === "disc") {
    const item = dlg.getByRole("button", { name: "Discount this item" }).first();
    if (await item.isEnabled({ timeout: 3000 }).catch(() => false)) {
      await item.click();
      await dlg.getByLabel(/^item discount \(/).fill("10");
      await dlg.getByLabel("Reason for the item discount").selectOption({ index: 1 });
    }
    const bill = dlg.getByLabel(/^bill discount \(/);
    if (await bill.isEnabled({ timeout: 3000 }).catch(() => false)) {
      await bill.fill("5");
      await dlg.getByLabel("Reason for the bill discount").selectOption({ index: 1 });
    }
  }
  await dlg.getByRole("button", { name: /Mark Paid|Settle Rs 0/ }).click();
  await page.getByRole("button", { name: "Not now" }).click({ timeout: 2500 }).catch(() => {}); // a tax-invoice print question
  await dlg.waitFor({ state: "detached", timeout: 10000 }).catch(() => {});
  await page.waitForTimeout(800);
  const box = await page.getByRole("alert").filter({ hasText: /could not be loaded|went wrong on this page/ }).count();
  const onList = await page.getByRole("heading", { name: "Active Orders" }).count();
  const paid = (await call(ADMIN, "GET", `/orders/${id}`)).d.paymentStatus;
  const ok = paid === "paid" && !box && onList > 0 && errors.length === 0;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${role} ${kase}: order #${id} ${paid}${box ? ", error box shown" : ""}${onList ? "" : ", Active Orders gone"}${errors.length ? ` · ${errors.join(" | ")}` : ""}`);
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
