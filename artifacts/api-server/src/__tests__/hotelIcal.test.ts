// Step 10 H4 (docs/specs/step10-hotel.md v4, section 10a): free iCal calendar sync. The parser, the classification of
// Airbnb, Booking.com and Vrbo/Expedia-style feeds, the SSRF guard, imports, cancellations (2 missed fetches, future only),
// double bookings, the export feed, roles and the poller. PGlite + migrations 019, 032-034, 038 and the real routes.
// Today is 2026-12-06 (Nepal). The platform samples are illustrative where the platform does not document its text.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable, cafeTablesTable, hotelChannelsTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { parseIcs, classify, buildIcs, addressAllowed, fetchFeed, icalDeps, IcalFetchError, redactIcalUrl } from "../lib/ical";
import { syncFeed, pollDue, backoffMinutes } from "../lib/icalSync";

const mig = (f: string) => readFileSync(fileURLToPath(new URL(`../../../../db/migrations/${f}`, import.meta.url)), "utf8");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const users: Record<string, { id: number; role: string }> = {};
const resign = async () => { const { signToken } = await import("../lib/auth"); for (const [username, u] of Object.entries(users)) tokens[username] = signToken({ id: u.id, username, role: u.role, tokenVersion: 0 }); };
const room: Record<string, number> = {};
const ch: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  const type = r.headers.get("content-type") ?? "";
  return { status: r.status, body: type.includes("json") ? await r.json() : null as any };
}
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const nightsOf = async (tableId: number) => (await q(`SELECT night::text AS n, kind, reservation_id, block_id FROM hotel_room_nights WHERE table_id = ${tableId} ORDER BY night`));

// ── the feeds the fake platform serves (by URL) ──
const feeds: Record<string, { status: number; body?: string; etag?: string } | Error> = {};
const mails: { to: string[]; subject: string; html: string }[] = [];
const allMails: { to: string[]; subject: string; html: string }[] = []; // every email of the run (rehearsal 1C evidence: ICAL_MAIL_DUMP=<file>)
const cal = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN", ...events, "END:VCALENDAR"].join("\r\n") + "\r\n";
const ev = (uid: string, start: string, end: string, summary: string, extra: string[] = []) =>
  ["BEGIN:VEVENT", `UID:${uid}`, `DTSTAMP:20261201T000000Z`, `DTSTART;VALUE=DATE:${start.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${end.replace(/-/g, "")}`, `SUMMARY:${summary}`, ...extra, "END:VEVENT"].join("\r\n");
// Airbnb style (observed, not documented by Airbnb): a booking is "Reserved" with a reservation URL; other blocks "Airbnb (Not available)"
const airbnbBooking = (uid: string, s: string, e: string, code: string) => ev(uid, s, e, "Reserved", [`DESCRIPTION:Reservation URL: https://www.airbnb.com/hosting/reservations/details/${code}\\nPhone Number (Last 4 Digits): 1234`]);
const airbnbBlock = (uid: string, s: string, e: string) => ev(uid, s, e, "Airbnb (Not available)");
// Booking.com style (illustrative; text not documented): every booked or closed night is "CLOSED - Not available"
const bookingClosed = (uid: string, s: string, e: string) => ev(uid, s, e, "CLOSED - Not available");
// Expedia / Vrbo style (illustrative): "Blocked" dates
const vrboBlocked = (uid: string, s: string, e: string) => ev(uid, s, e, "Blocked");

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-06T03:00:00Z"));
  ctx = await freshDb();
  await ctx.client.exec(mig("019_hotel_guests.sql"));
  for (const [i, n] of ["103", "104", "105", "106", "201", "202"].entries())
    [{ id: room[n] }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 100 + i, name: n, token: `t${n}`, isRoom: true }).returning();
  for (const f of ["032_hotel_reservations.sql", "033_ird_pack.sql", "034_hotel_folio.sql", "038_hotel_ical.sql"]) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["sup", "supervisor"], ["rec", "reception"], ["acct", "accountant"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
    users[username] = { id: u.id, role };
  }
  // Airbnb and Booking.com are seeded by migration 032; Vrbo is added like an admin would
  ch.airbnb = (await q(`SELECT id FROM hotel_channels WHERE code = 'airbnb'`))[0].id;
  ch.booking_com = (await q(`SELECT id FROM hotel_channels WHERE code = 'booking'`))[0].id;
  [{ id: ch.vrbo }] = await ctx.db.insert(hotelChannelsTable).values({ code: "vrbo", name: "Vrbo", kind: "ota", collectModel: "ota_collects" }).returning();
  icalDeps.fetchFeed = async (url: string) => {
    const f = feeds[url];
    if (!f) throw new IcalFetchError("no such feed in the test");
    if (f instanceof Error) throw f;
    if (f.status === 304) return { status: 304 } as any;
    if (f.status !== 200) throw new IcalFetchError(`The platform answered HTTP ${f.status}.`);
    return { status: 200, body: f.body!, etag: f.etag ?? null, lastModified: null };
  };
  icalDeps.mail = async (to: string[], subject: string, html: string) => { mails.push({ to, subject, html }); allMails.push({ to, subject, html }); };
  process.env.ADMIN_ALERT_EMAIL = "owner@example.com";
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 180000);
afterAll(async () => {
  if (process.env.ICAL_MAIL_DUMP) writeFileSync(process.env.ICAL_MAIL_DUMP, allMails.map(m => JSON.stringify(m)).join(String.fromCharCode(10)));
  await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers();
});

// ─────────────────────────────── the parser ───────────────────────────────
describe("parseIcs", () => {
  it("unfolds lines, unescapes text, reads CRLF or LF, all-day and timed dates, DURATION and a missing end", () => {
    const text = [
      "BEGIN:VCALENDAR", "VERSION:2.0",
      "BEGIN:VEVENT", "UID:a1", "DTSTART;VALUE=DATE:20261220", "DTEND;VALUE=DATE:20261223", "SUMMARY:Reserved", "DESCRIPTION:Line one\\nTwo\\, with comma \\; semi", " colon folded", "END:VEVENT",
      // 20:00 UTC on the 20th is 01:45 on the 21st in Nepal
      "BEGIN:VEVENT", "UID:a2", "DTSTART:20261220T200000Z", "DTEND:20261222T050000Z", "SUMMARY:Timed", "END:VEVENT",
      "BEGIN:VEVENT", "UID:a3", "DTSTART;TZID=Asia/Kathmandu:20261224T140000", "DURATION:P2D", "SUMMARY:With duration", "END:VEVENT",
      "BEGIN:VEVENT", "UID:a4", "DTSTART;VALUE=DATE:20261230", "SUMMARY:No end", "END:VEVENT",
      "BEGIN:VEVENT", "UID:a5", "DTSTART;VALUE=DATE:20261201", "RRULE:FREQ=WEEKLY", "SUMMARY:Repeats", "END:VEVENT",
      "BEGIN:VEVENT", "UID:a6", "DTSTART;VALUE=DATE:20261205", "DTEND;VALUE=DATE:20261206", "STATUS:CANCELLED", "SUMMARY:Gone", "END:VEVENT",
      "BEGIN:VEVENT", "SUMMARY:No UID", "DTSTART;VALUE=DATE:20261205", "END:VEVENT",
      "garbage line without colon",
      "END:VCALENDAR"].join("\n");
    const p = parseIcs(text);
    expect(p.calendar).toBe(true);
    const by = Object.fromEntries(p.events.map(e => [e.uid, e]));
    expect(by.a1).toMatchObject({ start: "2026-12-20", end: "2026-12-23", summary: "Reserved", description: "Line one\nTwo, with comma ; semicolon folded" });
    expect(by.a2).toMatchObject({ start: "2026-12-21", end: "2026-12-22" });
    expect(by.a3).toMatchObject({ start: "2026-12-24", end: "2026-12-26" });
    expect(by.a4).toMatchObject({ start: "2026-12-30", end: "2026-12-31" });
    expect(by.a5.recurring).toBe(true);
    expect(by.a6.cancelled).toBe(true);
    expect(p.skipped.map(s => s.why)).toContain("no UID");
    expect(parseIcs(text.replace(/\n/g, "\r\n")).events).toHaveLength(p.events.length);
    expect(parseIcs("<html>not a calendar</html>").calendar).toBe(false);
  });
});

describe("classify (by SUMMARY, best effort)", () => {
  it("Airbnb style: Reserved is a booking with its reference; Airbnb (Not available) and prep time are rules", () => {
    const p = parseIcs(cal(airbnbBooking("x1@airbnb.com", "2026-12-20", "2026-12-23", "HMABCD1234"), airbnbBlock("x2@airbnb.com", "2026-12-24", "2026-12-25"),
      ev("x3@airbnb.com", "2026-12-25", "2026-12-26", "Preparation time")));
    expect(p.events.map(e => classify(e))).toEqual([{ kind: "booking", ref: "HMABCD1234" }, { kind: "rule", ref: null }, { kind: "rule", ref: null }]);
  });
  it("Booking.com style CLOSED and Vrbo style Blocked are unrecognised blocks; our own UID is an echo", () => {
    expect(classify({ uid: "1@booking.com", summary: "CLOSED - Not available", description: "" })).toEqual({ kind: "block", ref: null });
    expect(classify({ uid: "v1", summary: "Blocked", description: "" })).toEqual({ kind: "block", ref: null });
    expect(classify({ uid: "res-12@sulimhadurbar.com", summary: "Not available", description: "" })).toEqual({ kind: "echo", ref: null });
  });
});

// ─────────────────────────────── the SSRF guard ───────────────────────────────
describe("SSRF guard (change C)", () => {
  it("refuses localhost, private, link-local, CGNAT, multicast, metadata and IPv6 local addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "224.0.0.1", "255.255.255.255",
      "::1", "::", "fe80::1", "fd00:ec2::254", "fc00::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1"]) expect([ip, addressAllowed(ip)]).toEqual([ip, false]);
    for (const ip of ["52.4.1.20", "172.32.0.1", "8.8.8.8", "2a03:2880:f12f:83:face:b00c:0:25de"]) expect([ip, addressAllowed(ip)]).toEqual([ip, true]);
  });
  const real = { lookup: icalDeps.lookup, request: icalDeps.request };
  const reply = (status: number, headers: Record<string, string>, body = "") => ({ status, headers, body: (async function* () { yield Buffer.from(body); })(), cancel: () => {} });
  async function withNet(dns: Record<string, string>, pages: Record<string, ReturnType<typeof reply>>, fn: (calls: any[]) => Promise<void>) {
    const calls: any[] = [];
    icalDeps.lookup = async (host: string) => { if (!dns[host]) throw new Error("ENOTFOUND"); return [{ address: dns[host], family: dns[host].includes(":") ? 6 : 4 }]; };
    icalDeps.request = async (o: any) => { calls.push({ url: o.url.href, address: o.address }); return pages[o.url.href] ?? reply(404, {}); };
    try { await fn(calls); } finally { icalDeps.lookup = real.lookup; icalDeps.request = real.request; }
  }
  it("refuses http, a user name in the link, another port and a local host name before any connection", async () => {
    await withNet({}, {}, async (calls) => {
      for (const u of ["http://example.com/a.ics", "https://user:pw@example.com/a.ics", "https://example.com:8443/a.ics", "https://localhost/a.ics", "https://metadata.google.internal/a.ics"])
        await expect(fetchFeed(u, {})).rejects.toBeInstanceOf(IcalFetchError);
      expect(calls).toEqual([]);
    });
  });
  it("refuses a host whose DNS answer is private (checked after resolution)", async () => {
    await withNet({ "evil.example": "10.0.0.7" }, {}, async (calls) => {
      await expect(fetchFeed("https://evil.example/cal.ics", {})).rejects.toThrow(/private or local/);
      expect(calls).toEqual([]);
    });
  });
  it("checks every redirect: a hop to the metadata address or to http is refused", async () => {
    await withNet({ "ok.example": "52.4.1.20", "meta.example": "169.254.169.254" }, {
      "https://ok.example/a.ics": reply(302, { location: "https://meta.example/latest" }),
      "https://ok.example/b.ics": reply(301, { location: "http://ok.example/plain.ics" }),
    }, async (calls) => {
      await expect(fetchFeed("https://ok.example/a.ics", {})).rejects.toThrow(/private or local/);
      await expect(fetchFeed("https://ok.example/b.ics", {})).rejects.toThrow(/https/);
      expect(calls.map(c => c.url)).toEqual(["https://ok.example/a.ics", "https://ok.example/b.ics"]);
    });
  });
  it("connects to the checked address, sends ETag and Last-Modified back, reads 304, limits redirects and size", async () => {
    const big = "x".repeat(2 * 1024 * 1024 + 10);
    await withNet({ "ok.example": "52.4.1.20" }, {
      "https://ok.example/cal.ics": reply(200, { etag: '"v1"', "last-modified": "Tue, 01 Dec 2026 00:00:00 GMT" }, cal()),
      "https://ok.example/same.ics": reply(304, {}),
      "https://ok.example/big.ics": reply(200, {}, big),
      "https://ok.example/r0": reply(302, { location: "/r1" }), "https://ok.example/r1": reply(302, { location: "/r2" }),
      "https://ok.example/r2": reply(302, { location: "/r3" }), "https://ok.example/r3": reply(302, { location: "/r4" }),
    }, async (calls) => {
      const got = await fetchFeed("https://ok.example/cal.ics", {});
      expect(got).toMatchObject({ status: 200, etag: '"v1"' });
      expect(calls[0].address).toBe("52.4.1.20");
      expect((await fetchFeed("https://ok.example/same.ics", { etag: '"v1"' })).status).toBe(304);
      await expect(fetchFeed("https://ok.example/big.ics", {})).rejects.toThrow(/2 MB/);
      await expect(fetchFeed("https://ok.example/r0", {})).rejects.toThrow(/redirect/i);
    });
  });
  it("the request log never shows an export token", () => {
    expect(redactIcalUrl("/api/public/ical/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789abcdefg/room-103.ics")).toBe("/api/public/ical/***/room-103.ics");
    expect(redactIcalUrl("/api/hotel/today")).toBe("/api/hotel/today");
  });
});

// ─────────────────────────────── imports ───────────────────────────────
const A103 = "https://www.airbnb.com/calendar/ical/103.ics?s=secret103";
let feed103 = 0;
let manualId104 = 0;
describe("imports (Airbnb feed on room 103)", () => {
  it("the admin adds the feed; it is fetched at once; the URL is never sent back", async () => {
    feeds[A103] = { status: 200, body: cal(airbnbBooking("b1@airbnb.com", "2026-12-20", "2026-12-23", "HMAAA11111"), airbnbBlock("r1@airbnb.com", "2026-12-26", "2026-12-28"),
      ev("res-999@sulimhadurbar.com", "2026-12-28", "2026-12-29", "Not available")) };
    expect((await api("rec", "POST", "/hotel/ical/feeds", { tableId: room["103"], channelId: ch.airbnb, url: A103 })).status).toBe(403);
    const r = await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["103"], channelId: ch.airbnb, url: A103 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    feed103 = r.body.id;
    expect(JSON.stringify(r.body)).not.toContain("secret103");
    expect(r.body).toMatchObject({ urlHost: "www.airbnb.com", lastError: null, eventCount: 3, unrecognised: "hold" });
    const list = await api("acct", "GET", "/hotel/ical");
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toContain("secret103");
  });
  it("a booking becomes a reservation to complete: channel, dates, reference, nights held, a placeholder guest", async () => {
    const [res] = await q(`SELECT *, arrival::text AS arrival, departure::text AS departure FROM hotel_reservations WHERE source = 'ical'`);
    expect(res).toMatchObject({ table_id: room["103"], channel_id: ch.airbnb, booking_ref: "HMAAA11111", to_complete: true, status: "confirmed" });
    expect([res.arrival, res.departure]).toEqual(["2026-12-20", "2026-12-23"]);
    expect((await nightsOf(room["103"])).map(n => n.n)).toEqual(["2026-12-20", "2026-12-21", "2026-12-22"]);
    const v = await api("rec", "GET", `/hotel/reservations/${res.id}`);
    expect(v.body).toMatchObject({ toComplete: true, source: "ical", guestName: "Platform guest (to complete)" });
    const kinds = await q(`SELECT uid, kind FROM hotel_ical_events ORDER BY uid`);
    expect(kinds).toEqual([{ uid: "b1@airbnb.com", kind: "booking" }, { uid: "r1@airbnb.com", kind: "rule" }]); // the echo is not even stored
  });
  it("the Today page lists it to complete; check-in is refused until it is completed (the name), then until the guest's ID is given", async () => {
    const t = await api("rec", "GET", "/hotel/today");
    expect(t.body.sync.toComplete.map((r: any) => r.bookingRef)).toEqual(["HMAAA11111"]);
    const [res] = await q(`SELECT id FROM hotel_reservations WHERE booking_ref = 'HMAAA11111'`);
    vi.setSystemTime(new Date("2026-12-20T03:00:00Z"));
    await resign();
    try {
      const t2 = await api("rec", "GET", "/hotel/today");
      expect(t2.body.sync.arrivalsToComplete.map((r: any) => r.id)).toEqual([res.id]);
      const ci = await api("rec", "POST", `/hotel/reservations/${res.id}/check-in`, { idType: "citizenship", idNo: "CZ-1" });
      expect(ci.status).toBe(400);
      expect(ci.body.error).toMatch(/Complete this booking first/);
      expect((await api("rec", "POST", `/hotel/reservations/${res.id}/complete`, {})).status).toBe(400);
      const c = await api("rec", "POST", `/hotel/reservations/${res.id}/complete`, { guestName: "Test Guest One", nationality: "India" });
      expect(c.status, JSON.stringify(c.body)).toBe(200);
      expect(c.body).toMatchObject({ toComplete: false, guestName: "Test Guest One" });
      const ci2 = await api("rec", "POST", `/hotel/reservations/${res.id}/check-in`, {}); // a completed import still needs the ID
      expect(ci2.status).toBe(400);
      expect(ci2.body.needsId).toBe(true);
      // undo: it stays confirmed for the later tests
    } finally { vi.setSystemTime(new Date("2026-12-06T03:00:00Z")); await resign(); }
  });
  it("the manual quick-add keeps the reference unique per platform", async () => {
    const r = await api("rec", "POST", "/hotel/reservations", { tableId: room["201"], guestName: "Someone", arrival: "2027-01-10", departure: "2027-01-11", channelId: ch.airbnb, bookingRef: "HMAAA11111" });
    expect(r.status).toBe(409);
  });
});

describe("cancellations: 2 missed fetches, future events only (change B)", () => {
  const A105 = "https://www.airbnb.com/calendar/ical/105.ics?s=x";
  let feed = 0;
  it("missing once changes nothing; missing twice cancels a booking still to complete and releases its nights", async () => {
    feeds[A105] = { status: 200, body: cal(airbnbBooking("c1", "2026-12-10", "2026-12-12", "HMCCC00001"), airbnbBooking("c2", "2026-12-06", "2026-12-08", "HMCCC00002"),
      airbnbBooking("c3", "2027-03-01", "2027-03-03", "HMCCC00003")) };
    feed = (await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["105"], channelId: ch.airbnb, url: A105 })).body.id;
    expect((await nightsOf(room["105"])).map(n => n.n)).toEqual(["2026-12-06", "2026-12-07", "2026-12-10", "2026-12-11", "2027-03-01", "2027-03-02"]);
    // the platform drops c1 (future), c2 (arrives today) and c3 (the farthest: beyond what the feed now shows)
    feeds[A105] = { status: 200, body: cal(airbnbBooking("c4", "2027-01-05", "2027-01-06", "HMCCC00004")) };
    await syncFeed(feed);
    expect((await nightsOf(room["105"])).map(n => n.n)).toContain("2026-12-10");
    expect((await q(`SELECT uid, status, missed FROM hotel_ical_events WHERE feed_id = ${feed} AND uid = 'c1'`))[0]).toMatchObject({ status: "missing", missed: 1 });
    await syncFeed(feed);
    const n = (await nightsOf(room["105"])).map(n => n.n);
    expect(n).not.toContain("2026-12-10");
    const [c1] = await q(`SELECT status, cancel_reason FROM hotel_reservations WHERE booking_ref = 'HMCCC00001'`);
    expect(c1.status).toBe("cancelled");
    expect(c1.cancel_reason).toMatch(/Airbnb/);
    // starts today: never released by itself
    expect(n).toContain("2026-12-06");
    expect((await q(`SELECT status FROM hotel_reservations WHERE booking_ref = 'HMCCC00002'`))[0].status).toBe("confirmed");
    // beyond the visible window (the feed now ends 2027-01-06): kept, flagged for reception
    expect(n).toContain("2027-03-01");
    const [c3] = await q(`SELECT status, platform_alert FROM hotel_reservations WHERE booking_ref = 'HMCCC00003'`);
    expect(c3.status).toBe("confirmed");
    expect(c3.platform_alert).toMatch(/Cancelled on the platform\?/);
  });
  it("a completed booking that disappears is flagged 'Cancelled on the platform?', never cancelled; Keep clears it", async () => {
    const [c4] = await q(`SELECT id FROM hotel_reservations WHERE booking_ref = 'HMCCC00004'`);
    expect((await api("rec", "POST", `/hotel/reservations/${c4.id}/complete`, { guestName: "Test Guest Four" })).status).toBe(200);
    feeds[A105] = { status: 200, body: cal(airbnbBooking("c5", "2027-02-05", "2027-02-06", "HMCCC00005")) };
    await syncFeed(feed); await syncFeed(feed);
    const [r] = await q(`SELECT status, platform_alert FROM hotel_reservations WHERE id = ${c4.id}`);
    expect(r.status).toBe("confirmed");
    expect(r.platform_alert).toMatch(/Cancelled on the platform\?/);
    expect((await api("rec", "GET", "/hotel/today")).body.sync.platformAlerts.map((x: any) => x.id)).toContain(c4.id);
    const k = await api("rec", "POST", `/hotel/reservations/${c4.id}/platform-alert`, { action: "keep", reason: "Guest confirmed by phone" });
    expect(k.status, JSON.stringify(k.body)).toBe(200);
    expect((await q(`SELECT platform_alert FROM hotel_reservations WHERE id = ${c4.id}`))[0].platform_alert).toBeNull();
  });
  it("an HTTP error, a timeout, junk or a suddenly empty feed releases nothing and counts as a failure", async () => {
    feeds[A105] = { status: 200, body: cal(airbnbBooking("c5", "2027-02-05", "2027-02-06", "HMCCC00005"), airbnbBooking("c6", "2027-02-10", "2027-02-11", "HMCCC00006"), airbnbBooking("c7", "2027-02-12", "2027-02-13", "HMCCC00007")) };
    expect((await syncFeed(feed)).ok).toBe(true);
    const before = await nightsOf(room["105"]);
    for (const f of [{ status: 500 }, new IcalFetchError("The platform did not answer within 15 seconds."), { status: 200, body: "<html>maintenance</html>" }, { status: 200, body: cal() }] as any[]) {
      feeds[A105] = f;
      const out = await syncFeed(feed);
      expect(out.ok).toBe(false);
    }
    expect(await nightsOf(room["105"])).toEqual(before);
    const [fd] = await q(`SELECT failures, last_error FROM hotel_ical_feeds WHERE id = ${feed}`);
    expect(fd.failures).toBe(4);
    expect(fd.last_error).toMatch(/empty/);
  });
});

describe("double bookings are loud, never dropped", () => {
  const B104 = "https://admin.booking.com/hotel/hoteladmin/ical.html?t=b104";
  const V104 = "https://www.vrbo.com/icalendar/v104.ics";
  let manual = 0;
  it("a platform sells a night already taken: both kept, a conflict row, the banner, the owner's list and an email", async () => {
    await api("admin", "PATCH", "/hotel/ical/settings", { alertEmails: "supervisor@example.com" });
    manual = manualId104 = (await api("rec", "POST", "/hotel/reservations", { tableId: room["104"], guestName: "Walk-in Test", arrival: "2026-12-15", departure: "2026-12-17" })).body.id;
    mails.length = 0;
    feeds[B104] = { status: 200, body: cal(bookingClosed("bk1", "2026-12-16", "2026-12-19")) };
    const f = await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["104"], channelId: ch.booking_com, url: B104 });
    expect(f.status).toBe(201);
    const n = await nightsOf(room["104"]);
    expect(n.find(x => x.n === "2026-12-16")!.reservation_id).toBe(manual); // never taken from anyone
    expect(n.filter(x => x.block_id).map(x => x.n)).toEqual(["2026-12-17", "2026-12-18"]); // held for reception to check
    const conflicts = await q(`SELECT night::text AS night, held_reservation_id FROM hotel_ical_conflicts WHERE resolved_at IS NULL`);
    expect(conflicts).toEqual([{ night: "2026-12-16", held_reservation_id: manual }]);
    const t = await api("rec", "GET", "/hotel/today");
    expect(t.body.sync.conflicts).toHaveLength(1);
    expect(t.body.sync.holds.map((h: any) => h.summary)).toEqual(["CLOSED - Not available"]);
    expect(mails.some(m => /double booking/i.test(m.subject) && m.to.includes("owner@example.com") && m.to.includes("supervisor@example.com"))).toBe(true);
    const o = await api("sup", "GET", "/owner/summary");
    expect(JSON.stringify(o.body.attention)).toMatch(/Double booking/);
  });
  it("two platforms selling the same night is a conflict too", async () => {
    // vb1 covers the 18th (held by Booking.com's hold) and the 19th (free): not an echo (fix pack H4), so a hold and a conflict
    feeds[V104] = { status: 200, body: cal(vrboBlocked("vb1", "2026-12-18", "2026-12-20")) };
    expect((await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["104"], channelId: ch.vrbo, url: V104 })).status).toBe(201);
    expect((await q(`SELECT night::text AS night FROM hotel_ical_conflicts WHERE resolved_at IS NULL ORDER BY night`)).map(r => r.night)).toEqual(["2026-12-16", "2026-12-18"]);
  });
  it("reception resolves a conflict with a note; the accountant may only look", async () => {
    const [c] = await q(`SELECT id FROM hotel_ical_conflicts WHERE night = '2026-12-18'`);
    expect((await api("acct", "POST", `/hotel/ical/conflicts/${c.id}/resolve`, { note: "x" })).status).toBe(403);
    expect((await api("rec", "POST", `/hotel/ical/conflicts/${c.id}/resolve`, {})).status).toBe(400);
    expect((await api("rec", "POST", `/hotel/ical/conflicts/${c.id}/resolve`, { note: "Vrbo night was our own block coming back" })).status).toBe(200);
  });
  it("a hold is one tap away: 'It is a booking' makes it a booking to complete, 'Not a booking, ignore' releases it", async () => {
    const [hold] = await q(`SELECT e.id FROM hotel_ical_events e JOIN hotel_ical_feeds f ON f.id = e.feed_id WHERE f.channel_id = ${ch.booking_com} AND e.uid = 'bk1'`);
    const b = await api("rec", "POST", `/hotel/ical/events/${hold.id}/booking`, {});
    expect(b.status, JSON.stringify(b.body)).toBe(200);
    expect(b.body).toMatchObject({ toComplete: true, channelId: ch.booking_com, arrival: "2026-12-16", departure: "2026-12-19" });
    const [vb] = await q(`SELECT id FROM hotel_ical_events WHERE uid = 'vb1'`);
    expect((await api("rec", "POST", `/hotel/ical/events/${vb.id}/ignore`, {})).status).toBe(200);
    expect((await q(`SELECT status FROM hotel_ical_events WHERE id = ${vb.id}`))[0].status).toBe("ignored");
  });
  it("with 'Log only' an unrecognised event holds nothing; an exact copy of our own booking coming back is an echo", async () => {
    const L106 = "https://www.vrbo.com/icalendar/l106.ics";
    const mine = (await api("rec", "POST", "/hotel/reservations", { tableId: room["106"], guestName: "Direct Test", arrival: "2026-12-21", departure: "2026-12-23" })).body.id;
    feeds[L106] = { status: 200, body: cal(vrboBlocked("l1", "2026-12-25", "2026-12-27"), vrboBlocked("l2", "2026-12-21", "2026-12-23")) };
    const f = await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["106"], channelId: ch.vrbo, url: L106, unrecognised: "log" });
    expect(f.status).toBe(201);
    expect((await nightsOf(room["106"])).map(n => n.reservation_id)).toEqual([mine, mine]);
    expect((await q(`SELECT uid, kind FROM hotel_ical_events WHERE feed_id = ${f.body.id} ORDER BY uid`))).toEqual([{ uid: "l1", kind: "block" }, { uid: "l2", kind: "echo" }]);
    expect(await q(`SELECT 1 FROM hotel_ical_conflicts WHERE table_id = ${room["106"]}`)).toEqual([]);
  });
});

// ─────────────────────────────── export ───────────────────────────────
describe("the export feed", () => {
  let url = "", exportId = 0;
  const pub = (u: string, headers: Record<string, string> = {}) => fetch(u.replace("https://api.sulimhadurbar.com/api", base), { headers });
  it("the admin creates one link per room and platform; the token is shown once", async () => {
    expect((await api("rec", "POST", "/hotel/ical/exports", { tableId: room["104"], channelId: ch.airbnb })).status).toBe(403);
    const r = await api("admin", "POST", "/hotel/ical/exports", { tableId: room["104"], channelId: ch.airbnb });
    expect(r.status).toBe(201);
    url = r.body.url; exportId = r.body.id;
    expect(url).toMatch(/\/public\/ical\/[A-Za-z0-9_-]{43}\/room-104\.ics$/);
    expect((await api("admin", "POST", "/hotel/ical/exports", { tableId: room["104"], channelId: ch.airbnb })).status).toBe(409);
    const list = await api("admin", "GET", "/hotel/ical");
    expect(JSON.stringify(list.body)).not.toContain(url.split("/").at(-2));
  });
  it("busy dates only, all-day, check-out not blocked, stable UIDs, CRLF, other platforms' holds in and Airbnb's own out", async () => {
    const r = await pub(url);
    expect(r.status).toBe(200);
    expect(r.headers.get("content-type")).toMatch(/text\/calendar/);
    expect(r.headers.get("cache-control")).toMatch(/private/);
    const body = await r.text();
    expect(body).toMatch(/^BEGIN:VCALENDAR\r\n/);
    expect(body.split("\r\n").every(l => Buffer.byteLength(l) <= 75)).toBe(true);
    expect(body).not.toMatch(/Walk-in Test|Guest|Booking\.com|Vrbo|Rs\.|price/i);
    expect(body).toContain(`UID:res-${manualId104}@sulimhadurbar.com`);
    expect(body).toContain("DTSTART;VALUE=DATE:20261215\r\nDTEND;VALUE=DATE:20261217");
    expect(body).toContain("SUMMARY:Not available");
    expect(body).toContain("DTSTART;VALUE=DATE:20261217\r\nDTEND;VALUE=DATE:20261219"); // the Booking.com booking made from the hold (the 16th stays the walk-in's)
    expect(parseIcs(body).events.every(e => e.uid.endsWith("@sulimhadurbar.com"))).toBe(true);
    expect((await pub(url)).headers.get("etag")).toBe(r.headers.get("etag"));
  });
  it("ETag and 304; a wrong token 404; an empty room is a valid calendar; reads are counted", async () => {
    const r1 = await pub(url);
    const r2 = await pub(url, { "if-none-match": r1.headers.get("etag")! });
    expect(r2.status).toBe(304);
    expect((await pub(url.replace(/ical\/[^/]+/, "ical/AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"))).status).toBe(404);
    const e = await api("admin", "POST", "/hotel/ical/exports", { tableId: room["202"], channelId: ch.airbnb });
    const empty = await (await pub(e.body.url)).text();
    expect(parseIcs(empty)).toMatchObject({ calendar: true, events: [] });
    expect((await q(`SELECT read_count FROM hotel_ical_exports WHERE id = ${exportId}`))[0].read_count).toBeGreaterThanOrEqual(4);
  });
  it("a platform never gets its own nights back (the Airbnb feed's booking on 103 is left out of 103's Airbnb export)", async () => {
    const r = await api("admin", "POST", "/hotel/ical/exports", { tableId: room["103"], channelId: ch.airbnb });
    const body = await (await pub(r.body.url)).text();
    expect(parseIcs(body).events).toEqual([]);
    const r2 = await api("admin", "POST", "/hotel/ical/exports", { tableId: room["103"], channelId: ch.booking_com });
    expect(parseIcs(await (await pub(r2.body.url)).text()).events.map(e => [e.start, e.end])).toEqual([["2026-12-20", "2026-12-23"]]);
  });
  it("rotate gives a new link and kills the old one; revoke kills it", async () => {
    const r = await api("admin", "POST", `/hotel/ical/exports/${exportId}/rotate`, {});
    expect(r.status).toBe(201);
    expect((await pub(url)).status).toBe(404);
    expect((await pub(r.body.url)).status).toBe(200);
    expect((await api("admin", "POST", `/hotel/ical/exports/${r.body.id}/revoke`, {})).status).toBe(200);
    expect((await pub(r.body.url)).status).toBe(404);
  });
});
// ─────────────────────────────── fix pack H4 (owner, 2026-12-03) ───────────────────────────────
describe("fix pack H4", () => {
  const V201 = "https://www.vrbo.com/icalendar/v201.ics", A201 = "https://www.airbnb.com/calendar/ical/201.ics?s=y";
  let direct201 = 0;
  it("1. an unrecognised event over nights all held by other channels is an echo: two back-to-back bookings come back merged, no hold, no conflict, no email", async () => {
    direct201 = (await api("rec", "POST", "/hotel/reservations", { tableId: room["201"], guestName: "Direct Echo", arrival: "2026-12-21", departure: "2026-12-23" })).body.id;
    expect((await api("rec", "POST", "/hotel/reservations", { tableId: room["201"], guestName: "Booking Echo", arrival: "2026-12-23", departure: "2026-12-25", channelId: ch.booking_com, bookingRef: "BK-ECHO-1" })).status).toBe(201);
    mails.length = 0;
    feeds[V201] = { status: 200, body: cal(vrboBlocked("m1", "2026-12-21", "2026-12-25")) };
    const f = await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["201"], channelId: ch.vrbo, url: V201 });
    expect(f.status).toBe(201);
    expect(await q(`SELECT uid, kind FROM hotel_ical_events WHERE feed_id = ${f.body.id}`)).toEqual([{ uid: "m1", kind: "echo" }]);
    expect((await nightsOf(room["201"])).filter(n => n.block_id)).toEqual([]);
    expect(await q(`SELECT 1 FROM hotel_ical_conflicts WHERE table_id = ${room["201"]}`)).toEqual([]);
    expect(mails).toEqual([]);
  });
  it("2. a re-issued UID with the same dates is adopted: the hold stays and is never released", async () => {
    feeds[A201] = { status: 200, body: cal(ev("u1", "2027-01-10", "2027-01-12", "Not available")) };
    const f = (await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["201"], channelId: ch.airbnb, url: A201 })).body.id;
    const held = async () => (await nightsOf(room["201"])).filter(n => n.block_id).map(n => n.n);
    expect(await held()).toEqual(["2027-01-10", "2027-01-11"]);
    feeds[A201] = { status: 200, body: cal(ev("u2", "2027-01-10", "2027-01-12", "Not available"), ev("far", "2027-03-01", "2027-03-02", "Not available")) };
    for (let i = 0; i < 3; i++) expect((await syncFeed(f)).ok).toBe(true);
    expect(await held()).toEqual(["2027-01-10", "2027-01-11", "2027-03-01"]);
    expect(await q(`SELECT uid, status, missed FROM hotel_ical_events WHERE feed_id = ${f} AND start_date = '2027-01-10'`)).toEqual([{ uid: "u2", status: "active", missed: 0 }]);
  });
  it("2b. a feed's own hold never makes its other events echoes", async () => {
    const [f] = await q(`SELECT id FROM hotel_ical_feeds WHERE url = '${A201}'`);
    feeds[A201] = { status: 200, body: cal(ev("u2", "2027-01-10", "2027-01-12", "Not available"), ev("far", "2027-03-01", "2027-03-02", "Not available"), ev("inside", "2027-01-11", "2027-01-12", "Not available")) };
    await syncFeed(f.id);
    expect((await q(`SELECT kind FROM hotel_ical_events WHERE feed_id = ${f.id} AND uid = 'inside'`))[0].kind).toBe("block");
  });
  it("3. each looked-up address is tried in order, IPv4 first; the fetch fails only when all fail", async () => {
    const saved = { lookup: icalDeps.lookup, request: icalDeps.request };
    const calls: string[] = [];
    const ok = { status: 200, headers: {}, body: (async function* () { yield Buffer.from(cal()); })(), cancel: () => {} };
    let answer: { address: string; family: number }[] = [];
    icalDeps.lookup = async () => answer;
    icalDeps.request = async (o: any) => { calls.push(o.address); if (o.address.startsWith("2a03:dead")) throw Object.assign(new Error("connect ENETUNREACH"), { code: "ENETUNREACH" }); return { ...ok, body: (async function* () { yield Buffer.from(cal()); })() }; };
    try {
      answer = [{ address: "2a03:dead::1", family: 6 }, { address: "52.4.1.20", family: 4 }];
      expect((await fetchFeed("https://two.example/a.ics", {})).status).toBe(200);
      expect(calls).toEqual(["52.4.1.20"]);
      calls.length = 0;
      answer = [{ address: "2a03:dead::1", family: 6 }, { address: "2a03:2880::1", family: 6 }];
      expect((await fetchFeed("https://two.example/a.ics", {})).status).toBe(200);
      expect(calls).toEqual(["2a03:dead::1", "2a03:2880::1"]);
      answer = [{ address: "2a03:dead::1", family: 6 }, { address: "2a03:dead::2", family: 6 }];
      await expect(fetchFeed("https://two.example/a.ics", {})).rejects.toThrow(/could not be reached/);
      answer = [{ address: "52.4.1.20", family: 4 }, { address: "10.0.0.1", family: 4 }];
      await expect(fetchFeed("https://two.example/a.ics", {})).rejects.toThrow(/private or local/);
    } finally { icalDeps.lookup = saved.lookup; icalDeps.request = saved.request; }
  });
  it("4. IPv6: only 2000::/3, less 2001:db8::/32, 6to4 and Teredo; IPv4-mapped in dotted and hex forms", () => {
    for (const ip of ["::ffff:7f00:1", "::ffff:a00:1", "::ffff:127.0.0.1", "2002:7f00:1::", "2001:0:4136:e378:8000:63bf:3fff:fdd2", "2001::1", "2001:db8::1", "64:ff9b::7f00:1", "100::1", "4000::1", "fe80::1"])
      expect([ip, addressAllowed(ip)]).toEqual([ip, false]);
    for (const ip of ["2a03:2880:f12f:83:face:b00c:0:25de", "2606:4700::6810:84e5", "2001:4860:4860::8888", "::ffff:8.8.8.8", "::ffff:808:808"])
      expect([ip, addressAllowed(ip)]).toEqual([ip, true]);
  });
  it("5. a booking made elsewhere asks to be closed on Expedia / Trip.com by hand until ticked; new dates ask again", async () => {
    const list = async () => (await api("rec", "GET", "/hotel/today")).body.sync.manualClose;
    const first = await list();
    expect(first.platforms).toEqual(["Expedia", "Trip.com"]);
    expect(first.bookings.map((b: any) => b.id)).toContain(direct201);
    const exp = (await api("rec", "POST", "/hotel/reservations", { tableId: room["202"], guestName: "Expedia Guest", arrival: "2027-02-01", departure: "2027-02-02",
      channelId: (await q(`SELECT id FROM hotel_channels WHERE code = 'expedia'`))[0].id, bookingRef: "EXP-1" })).body.id;
    expect((await list()).bookings.map((b: any) => b.id)).not.toContain(exp);
    expect((await api("acct", "POST", `/hotel/reservations/${direct201}/manual-close`, {})).status).toBe(403);
    expect((await api("rec", "POST", `/hotel/reservations/${direct201}/manual-close`, {})).status).toBe(200);
    expect((await list()).bookings.map((b: any) => b.id)).not.toContain(direct201);
    expect((await api("rec", "POST", `/hotel/reservations/${direct201}/dates`, { arrival: "2026-12-28", departure: "2026-12-30" })).status).toBe(200);
    expect((await list()).bookings.map((b: any) => b.id)).toContain(direct201);
  });
});

describe("the poller", () => {
  it("backs off 15, 30, 60 minutes, then hourly", () => {
    expect([1, 2, 3, 4, 9].map(backoffMinutes)).toEqual([15, 30, 60, 60, 60]);
  });
  it("claims only due feeds; a feed failing for 3 hours emails the owner and supervisor once", async () => {
    feeds["https://www.airbnb.com/calendar/ical/105.ics?s=x"] = { status: 200, body: cal(airbnbBooking("c5", "2027-02-05", "2027-02-06", "HMCCC00005"), airbnbBooking("c6", "2027-02-10", "2027-02-11", "HMCCC00006"), airbnbBooking("c7", "2027-02-12", "2027-02-13", "HMCCC00007")) };
    const D = "https://www.airbnb.com/calendar/ical/dead.ics?s=dead";
    feeds[D] = { status: 503 };
    const f = await api("admin", "POST", "/hotel/ical/feeds", { tableId: room["202"], channelId: ch.vrbo, url: D });
    expect(f.body.lastError).toMatch(/503/);
    mails.length = 0;
    expect((await pollDue()).length).toBe(0); // not due yet (15 minutes)
    for (const h of [1, 2, 3.1, 4.2]) {
      vi.setSystemTime(new Date(Date.parse("2026-12-06T03:00:00Z") + h * 3600000));
      await pollDue();
    }
    const failing = (await api("rec", "GET", "/hotel/today")).body.sync.failingFeeds;
    vi.setSystemTime(new Date("2026-12-06T03:00:00Z"));
    const dead = mails.filter(m => /not been read/i.test(m.subject));
    expect(dead).toHaveLength(1);
    expect(dead[0].html).not.toContain("s=dead");
    expect(failing.map((f: any) => [f.room, f.dead])).toEqual([["202", true]]);
  });
  it("migration 038 runs twice cleanly", async () => {
    await ctx.client.exec(mig("038_hotel_ical.sql"));
  });
});
