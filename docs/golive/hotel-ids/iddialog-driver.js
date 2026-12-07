// The check-in ID dialog in a real browser (reception): an arrival with no ID; Check in opens the dialog with the first empty
// field focused; Save and check in finishes in one step. Also from the Rooms tab (a walk-in) and the folio. Screenshots to OUT.
const { chromium } = require("playwright-core"); const path = require("path"); const fs = require("fs");
const L = require("../reh1d/lib");
const OUT = path.join(__dirname, "..", "reh1d", "out", "iddialog"); fs.mkdirSync(OUT, { recursive: true });
const WEB = "http://localhost:5173";
const log = (...a) => console.log(a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 300));
(async () => {
  await L.start(); await L.logins();
  const setup = (await L.call("A", "GET", "/hotel/setup")).b;
  const room = n => setup.rooms.find(r => String(r.name).trim() === n)?.id;
  const today = new Date(Date.now() + 345 * 60000).toISOString().slice(0, 10), tomorrow = new Date(Date.now() + 345 * 60000 + 864e5).toISOString().slice(0, 10);
  for (const n of ["103", "104", "105", "202", "401"]) await L.call("A", "POST", `/hotel/rooms/${room(n)}/status`, { status: "ready", reason: "test" }).catch(() => {});
  const a = (await L.call("A", "POST", "/hotel/reservations", { tableId: room("103"), guestName: "Sita Nepali Guest", arrival: today, departure: tomorrow, adults: 2, nationality: "Nepal" })).b;
  const f = (await L.call("A", "POST", "/hotel/reservations", { tableId: room("202"), guestName: "Folio Guest", arrival: today, departure: tomorrow, adults: 1, channelId: setup.channels.find(c => c.code === "royal_mountain")?.id })).b;
  log("bookings", a?.id, f?.id, "agoda no-ref:", f?.bookingRef);
  const api = async (p) => (await L.call("A", "GET", p)).b;
  const b = await chromium.launch({ executablePath: path.join(process.env.LOCALAPPDATA, "ms-playwright/chromium-1234/chrome-win64/chrome.exe") });
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = []; p.on("pageerror", e => errors.push(e.message)); p.on("console", m => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await p.goto(WEB + "/login"); await p.fill('input[placeholder="Enter your username"]', "qa_reception"); await p.fill('input[placeholder="Enter your password"]', process.env.QA_PASSWORD ?? "");
  await p.click('button[type="submit"]'); await p.waitForURL(u => !u.pathname.startsWith("/login"), { timeout: 15000 });
  // 1. Today tab
  await p.goto(WEB + "/hotel"); await p.waitForTimeout(2000);
  const row = p.locator("div", { hasText: "Sita Nepali Guest" }).filter({ has: p.getByRole("button", { name: "Check in" }) }).last();
  await row.getByRole("button", { name: "Check in" }).click();
  const dlg = p.getByRole("dialog"); await dlg.waitFor({ timeout: 8000 }); await p.waitForTimeout(400);
  log("1 Today: dialog title:", await dlg.getByRole("heading").innerText(), "| focused:", await p.evaluate(() => document.activeElement?.id), "| nationality prefilled:", await p.inputValue("#ask-nat").catch(() => "?"), "| type:", await p.inputValue("#ask-idt"));
  await p.screenshot({ path: path.join(OUT, "1-today-dialog.png") });
  await p.fill("#ask-idn", "27-01-71-04512"); await dlg.getByRole("button", { name: "Save and check in" }).click(); await p.waitForTimeout(1500);
  const ra = await api(`/hotel/reservations/${a.id}`); log("1 Today: after save:", ra.status, ra.idType, ra.idNo);
  // 2. folio (the agency booking with no reference): the badge, then Check in from the folio
  await p.goto(WEB + "/hotel"); await p.waitForTimeout(1500);
  const badge = await p.getByText("no booking reference").count(); log("2 badge 'no booking reference' shown:", badge);
  await p.screenshot({ path: path.join(OUT, "2-today-badge.png") });
  log("2 folio check-in:", "via the booking dialog's Folio button");
  await p.locator("div", { hasText: "Folio Guest" }).filter({ has: p.getByRole("button", { name: "Check in" }) }).last().getByRole("button", { name: "Check in" }).click();
  await dlg.waitFor({ timeout: 8000 }); await p.waitForTimeout(400);
  log("2 dialog focused:", await p.evaluate(() => document.activeElement?.id));
  await p.selectOption("#ask-nat", "Nepal"); await p.selectOption("#ask-idt", "driving_licence"); await p.fill("#ask-idn", "01-06-00098765");
  await p.screenshot({ path: path.join(OUT, "3-dialog-filled.png") });
  await dlg.getByRole("button", { name: "Save and check in" }).click(); await p.waitForTimeout(1500);
  const rf = await api(`/hotel/reservations/${f.id}`); log("2 after save:", rf.status, rf.nationality, rf.idType, rf.idNo);
  // 2b. the folio: a booking opened, Folio, Check in
  const g = (await L.call("A", "POST", "/hotel/reservations", { tableId: room("401"), guestName: "Folio Path Guest", arrival: today, departure: tomorrow, adults: 1, nationality: "India" })).b;
  await L.call("A", "POST", `/hotel/rooms/${room("401")}/status`, { status: "ready", reason: "test" }).catch(() => {});
  await p.goto(WEB + "/hotel"); await p.waitForTimeout(1500);
  await p.getByText("Folio Path Guest").first().click(); await p.waitForTimeout(800);
  const folioBtn = p.getByRole("dialog").getByRole("button", { name: /Folio/ });
  log("2b booking dialog has a Folio button:", await folioBtn.count());
  if (await folioBtn.count()) {
    await folioBtn.first().click(); await p.waitForTimeout(1200);
    const ci = p.getByRole("dialog").getByRole("button", { name: "Check in", exact: true });
    log("2b folio shows Check in:", await ci.count());
    if (await ci.count()) {
      await ci.last().click(); await p.waitForTimeout(800);
      log("2b ID dialog over the folio, focused:", await p.evaluate(() => document.activeElement?.id), "| type preset for a foreigner:", await p.inputValue("#ask-idt").catch(() => "?"));
      await p.screenshot({ path: path.join(OUT, "5-folio-dialog.png") });
      await p.fill("#ask-idn", "Z1234567"); await p.getByRole("button", { name: "Save and check in" }).click(); await p.waitForTimeout(1500);
      const rg = await api(`/hotel/reservations/${g.id}`); log("2b after save:", rg.status, rg.nationality, rg.idType, rg.idNo);
      await p.keyboard.press("Escape"); await p.waitForTimeout(300); await p.keyboard.press("Escape");
    }
  }
  // 3. Rooms tab: a walk-in typed without an ID
  await p.goto(WEB + "/hotel?tab=rooms"); await p.waitForTimeout(1500);
  await p.getByRole("tab", { name: /Rooms/ }).click().catch(() => {}); await p.waitForTimeout(1200);
  const r104 = p.getByRole("button", { name: "Check in", exact: true }).first();
  if (await r104.count()) {
    await r104.click(); await p.waitForTimeout(600);
    await p.getByLabel("Guest name").first().fill("Walk-in Hari").catch(() => {});
    await p.getByRole("dialog").getByRole("button", { name: /^Check in$/ }).click(); await p.waitForTimeout(1200);
    const ask = p.getByRole("dialog", { name: /Check in Walk-in Hari/ });
    log("3 Rooms tab: ID dialog opened:", await ask.count(), "| focused:", await p.evaluate(() => document.activeElement?.id));
    await p.screenshot({ path: path.join(OUT, "4-rooms-walkin-dialog.png") });
    if (await ask.count()) { await p.fill("#ask-idn", "CZ-777"); await ask.getByRole("button", { name: "Save and check in" }).click(); await p.waitForTimeout(1500); }
    const st = (await L.call("A", "GET", "/stays/rooms")).b; const s104 = (Array.isArray(st) ? st : st.rooms ?? []).find(x => String(x.name).trim() === "104");
    log("3 Rooms tab: room 104 now:", JSON.stringify(s104?.stay ?? s104?.openStay ?? s104).slice(0, 160));
  } else log("3 Rooms tab: no Check in button found for 104");
  log("page errors:", errors.length ? errors : "none");
  await b.close(); L.stop();
})().catch(e => { console.error(e); L.stop(); process.exit(1); });
