// Step 10 H4 (docs/specs/step10-hotel.md v4, section 10a; research in docs/research/ical-sync.md): the iCal parts that need
// no database. A small parser for the platforms' feeds (RFC 5545 subset), the classification of their events, the export
// writer, and the feed fetch with its SSRF guard (owner's change C). No dependency is added.
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";
import https from "node:https";
import { Resend } from "resend";

export class IcalFetchError extends Error {}

// ── dates ──
const addDays = (day: string, n: number) => { const d = new Date(`${day}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const NEPAL_MS = (5 * 60 + 45) * 60000;
// A DATE (YYYYMMDD) or DATE-TIME value as the Nepal calendar date. UTC ("Z") is moved to Nepal time; a TZID or floating
// time is read as the date it shows (the platforms write the property's local date).
function dayOf(value: string): string | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, s, z] = m;
  if (z) return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, +(s ?? 0)) + NEPAL_MS).toISOString().slice(0, 10);
  const day = `${y}-${mo}-${d}`;
  return Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? null : day;
}
// P2D, P1W, P1DT2H, PT36H: whole days (at least one night)
function durationDays(v: string): number | null {
  const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return null;
  const days = (+(m[1] ?? 0)) * 7 + (+(m[2] ?? 0)) + Math.floor((+(m[3] ?? 0)) / 24);
  return Math.max(1, days);
}
const unescape = (v: string) => v.replace(/\\([\\;,nN])/g, (_, c) => (c === "n" || c === "N" ? "\n" : c));

export type IcsEvent = { uid: string; summary: string; description: string; start: string; end: string; cancelled: boolean; recurring: boolean };

export function parseIcs(text: string): { calendar: boolean; events: IcsEvent[]; skipped: { uid: string; why: string }[] } {
  const lines = String(text ?? "").replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  const events: IcsEvent[] = [], skipped: { uid: string; why: string }[] = [];
  let calendar = false, cur: Record<string, { params: Record<string, string>; value: string }> | null = null;
  for (const line of lines) {
    const colon = line.indexOf(":");
    if (colon < 1) continue; // junk
    const [head, ...paramParts] = line.slice(0, colon).split(";");
    const name = head.trim().toUpperCase(), value = line.slice(colon + 1);
    if (name === "BEGIN" && value.trim().toUpperCase() === "VCALENDAR") calendar = true;
    else if (name === "BEGIN" && value.trim().toUpperCase() === "VEVENT") cur = {};
    else if (name === "END" && value.trim().toUpperCase() === "VEVENT" && cur) {
      const e = cur; cur = null;
      const uid = e.UID?.value.trim() ?? "";
      if (!uid) { skipped.push({ uid: "", why: "no UID" }); continue; }
      const start = e.DTSTART ? dayOf(e.DTSTART.value) : null;
      if (!start) { skipped.push({ uid, why: "no start date" }); continue; }
      let end = e.DTEND ? dayOf(e.DTEND.value) : null;
      if (!end && e.DURATION) { const n = durationDays(e.DURATION.value); end = n ? addDays(start, n) : null; }
      if (!end || end <= start) end = addDays(start, 1);
      events.push({ uid: uid.slice(0, 300), summary: unescape(e.SUMMARY?.value ?? "").trim().slice(0, 300), description: unescape(e.DESCRIPTION?.value ?? "").trim().slice(0, 2000),
        start, end, cancelled: (e.STATUS?.value ?? "").trim().toUpperCase() === "CANCELLED", recurring: !!e.RRULE });
      if (events.length >= 3000) break;
    } else if (cur && !(name in cur)) {
      const params: Record<string, string> = {};
      for (const p of paramParts) { const i = p.indexOf("="); if (i > 0) params[p.slice(0, i).toUpperCase()] = p.slice(i + 1); }
      cur[name] = { params, value };
    }
  }
  return { calendar, events, skipped };
}

// ── classification (by SUMMARY, best effort: the platforms do not document their text) ──
export type IcalKind = "booking" | "block" | "rule" | "echo";
export const OUR_UID = /@sulimhadurbar\.com$/i;
const RULE = /^airbnb \(not available\)$|prep(aration)?\s*time|min(imum)?\.?\s*(stay|nights?)/i;
const BOOKING = /\b(reserved|booked|reservation|booking)\b/i;
export function platformRef(text: string): string | null {
  const url = /reservations\/details\/([A-Z0-9]{6,20})/i.exec(text);
  if (url) return url[1].toUpperCase();
  const code = /(?:confirmation|reservation|booking)\s*(?:code|number|no\.?|id)?\s*[:#]\s*([A-Z0-9][A-Z0-9-]{4,30})/i.exec(text);
  return code ? code[1].toUpperCase() : null;
}
export function classify(e: { uid: string; summary: string; description: string }): { kind: IcalKind; ref: string | null } {
  if (OUR_UID.test(e.uid)) return { kind: "echo", ref: null };
  const s = (e.summary ?? "").trim();
  if (RULE.test(s)) return { kind: "rule", ref: null };
  const ref = platformRef(e.description ?? "") ?? platformRef(s);
  if (BOOKING.test(s) || /reservation url|reservations\/details/i.test(e.description ?? "")) return { kind: "booking", ref };
  return { kind: "block", ref: null };
}

// ── the export writer (RFC 5545: CRLF, lines folded at 75 octets, all-day events) ──
function fold(line: string): string[] {
  const out: string[] = [];
  let cur = "", size = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (size + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; size = 0; }
    cur += ch; size += n;
  }
  out.push(cur);
  return out.map((l, i) => (i ? ` ${l}` : l));
}
const escapeText = (v: string) => v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const compact = (day: string) => day.replace(/-/g, "");
const stampOf = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
export type ExportEvent = { uid: string; start: string; end: string; sequence: number; stamp: Date };
export function buildIcs(name: string, events: ExportEvent[]): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Sulimha Durbar//PMS 1.0//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    `NAME:${escapeText(name)}`, `X-WR-CALNAME:${escapeText(name)}`, "REFRESH-INTERVAL;VALUE=DURATION:PT15M", "X-PUBLISHED-TTL:PT15M"];
  for (const e of events) lines.push("BEGIN:VEVENT", `UID:${e.uid}`, `DTSTAMP:${stampOf(e.stamp)}`, `DTSTART;VALUE=DATE:${compact(e.start)}`, `DTEND;VALUE=DATE:${compact(e.end)}`,
    "SUMMARY:Not available", `SEQUENCE:${e.sequence}`, "TRANSP:OPAQUE", "END:VEVENT");
  lines.push("END:VCALENDAR");
  return lines.flatMap(fold).join("\r\n") + "\r\n";
}

// The request log never shows an export token (pino logs the path)
export const redactIcalUrl = (url: string) => url.replace(/(\/public\/ical\/)[^/?]+/, "$1***");

// ── the SSRF guard (change C): only public addresses, checked after DNS and on every redirect ──
function v4Allowed(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  if (a === 0 || a === 10 || a === 127 || a >= 224) return false;           // this network, private, loopback, multicast, reserved
  if (a === 169 && b === 254) return false;                                  // link-local, cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return false;                         // private
  if (a === 192 && b === 168) return false;                                  // private
  if (a === 100 && b >= 64 && b <= 127) return false;                        // CGNAT
  if (a === 192 && b === 0) return false;                                    // IETF protocol assignments, TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return false;                     // benchmarking
  return true;
}
// The 8 groups of an IPv6 address ("::" expanded, a trailing dotted IPv4 read as two groups); null if it is not one
function v6Groups(ip: string): number[] | null {
  let v = ip.toLowerCase().split("%")[0];
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (dotted) {
    if (isIP(dotted[1]) !== 4) return null;
    const [a, b, c, d] = dotted[1].split(".").map(Number);
    v = v.slice(0, -dotted[1].length) + `${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = v.split("::");
  if (halves.length > 2) return null;
  const part = (x: string) => (x ? x.split(":") : []);
  const head = part(halves[0]), tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill("0"), ...tail].map(g => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return groups.some(Number.isNaN) ? null : groups;
}
// Fix pack H4 (owner, 2026-12-03): IPv6 is allowed only in global unicast 2000::/3, less documentation 2001:db8::/32,
// 6to4 2002::/16 and Teredo 2001::/32 (both can carry a private IPv4 inside); an IPv4-mapped address (::ffff:a.b.c.d or
// ::ffff:7f00:1) is judged as its IPv4
export function addressAllowed(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return v4Allowed(ip);
  if (kind !== 6) return false;
  const g = v6Groups(ip);
  if (!g) return false;
  if (g.slice(0, 5).every(x => x === 0) && g[5] === 0xffff) return v4Allowed(`${g[6] >> 8}.${g[6] & 255}.${g[7] >> 8}.${g[7] & 255}`);
  if ((g[0] & 0xe000) !== 0x2000) return false;                              // not 2000::/3
  if (g[0] === 0x2002) return false;                                         // 6to4
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return false;      // Teredo, documentation
  return true;
}
const BAD_HOST = /^(localhost|.*\.localhost|.*\.local|.*\.internal|.*\.home\.arpa)$/i;
function checkLink(u: URL) {
  if (u.protocol !== "https:") throw new IcalFetchError("Only https links are allowed.");
  if (u.username || u.password) throw new IcalFetchError("The link must not contain a user name or password.");
  if (u.port && u.port !== "443") throw new IcalFetchError("Only the standard https port (443) is allowed.");
  if (BAD_HOST.test(u.hostname)) throw new IcalFetchError("That link points to a private or local network address; it is refused.");
}
// A link typed on the settings screen: the same checks as a fetch, without the network
export function linkProblem(raw: string): string | null {
  let u: URL;
  try { u = new URL(String(raw ?? "").trim()); } catch { return "That is not a web link (it must start with https://)."; }
  try { checkLink(u); } catch (e: any) { return e.message; }
  return u.href.length > 2000 ? "That link is too long." : null;
}

type Reply = { status: number; headers: Record<string, string | string[] | undefined>; body: AsyncIterable<Uint8Array>; cancel: () => void };
const MAX_BYTES = 2 * 1024 * 1024, TIMEOUT_MS = 15000, MAX_REDIRECTS = 3;

// The connection goes to the address that was checked (no second DNS answer), with TLS checked against the host name
function httpsGet(o: { url: URL; address: string; family: number; headers: Record<string, string>; timeoutMs: number }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: o.address, family: o.family, port: 443, servername: o.url.hostname, method: "GET", path: `${o.url.pathname}${o.url.search}`,
      headers: { ...o.headers, host: o.url.host }, timeout: o.timeoutMs }, res =>
      resolve({ status: res.statusCode ?? 0, headers: res.headers as any, body: res, cancel: () => res.destroy() }));
    req.on("timeout", () => req.destroy(new IcalFetchError("The platform did not answer within 15 seconds.")));
    req.on("error", reject);
    req.end();
  });
}

async function sendMail(to: string[], subject: string, html: string) {
  if (!process.env.RESEND_API_KEY) return;
  await new Resend(process.env.RESEND_API_KEY).emails.send({ from: process.env.RESEND_FROM_EMAIL ?? "noreply@example.com", to, subject, html });
}

// The network and email, replaceable in tests
export const icalDeps = {
  lookup: async (host: string) => dnsLookup(host, { all: true, verbatim: true }) as Promise<{ address: string; family: number }[]>,
  request: httpsGet as (o: { url: URL; address: string; family: number; headers: Record<string, string>; timeoutMs: number }) => Promise<Reply>,
  fetchFeed: (url: string, cond: { etag?: string | null; lastModified?: string | null }) => fetchFeed(url, cond),
  mail: sendMail as (to: string[], subject: string, html: string) => Promise<void>,
};

export type FeedReply = { status: 200; body: string; etag: string | null; lastModified: string | null } | { status: 304 };
// Reads a feed: https only, every hop checked, 15 s, 2 MB, ETag and Last-Modified sent back. Errors never contain the link.
export async function fetchFeed(raw: string, cond: { etag?: string | null; lastModified?: string | null }): Promise<FeedReply> {
  let url: URL;
  try { url = new URL(raw); } catch { throw new IcalFetchError("The saved link is not a valid web link."); }
  const deadline = Date.now() + TIMEOUT_MS;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    checkLink(url);
    let addrs: { address: string; family: number }[];
    try { addrs = await icalDeps.lookup(url.hostname); } catch { throw new IcalFetchError(`The platform's address (${url.hostname}) could not be found.`); }
    if (!addrs.length || addrs.some(a => !addressAllowed(a.address))) throw new IcalFetchError(`${url.hostname} points to a private or local network address; it is refused.`);
    // fix pack H4: every address checked above; tried in order, IPv4 first; the fetch fails only when all of them fail
    const order = [...addrs].sort((a, b) => (a.family === 4 ? 0 : 1) - (b.family === 4 ? 0 : 1));
    const headers: Record<string, string> = { "user-agent": "SulimhaDurbar-PMS/1.0", accept: "text/calendar, */*;q=0.5", "accept-encoding": "identity" };
    if (cond.etag) headers["if-none-match"] = cond.etag;
    if (cond.lastModified) headers["if-modified-since"] = cond.lastModified;
    let r: Reply | null = null, last: any = null;
    for (const a of order) {
      if (Date.now() > deadline) break;
      try { r = await icalDeps.request({ url, address: a.address, family: a.family, headers, timeoutMs: Math.max(1000, deadline - Date.now()) }); break; }
      catch (e: any) { last = e; }
    }
    if (!r) throw last instanceof IcalFetchError ? last : new IcalFetchError(`${url.hostname} could not be reached (${String(last?.code ?? last?.message ?? "network error").slice(0, 60)}).`);
    const h = (k: string) => { const v = r!.headers[k]; return Array.isArray(v) ? v[0] : v ?? null; };
    if ([301, 302, 303, 307, 308].includes(r.status)) {
      r.cancel();
      const loc = h("location");
      if (!loc) throw new IcalFetchError(`${url.hostname} sent a redirect without a link.`);
      if (hop === MAX_REDIRECTS) throw new IcalFetchError("Too many redirects (more than 3).");
      url = new URL(loc, url);
      continue;
    }
    if (r.status === 304) { r.cancel(); return { status: 304 }; }
    if (r.status !== 200) { r.cancel(); throw new IcalFetchError(`The platform answered HTTP ${r.status}.`); }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of r.body) {
      size += c.length;
      if (size > MAX_BYTES) { r.cancel(); throw new IcalFetchError("The calendar is larger than 2 MB; it is refused."); }
      if (Date.now() > deadline) { r.cancel(); throw new IcalFetchError("The platform did not answer within 15 seconds."); }
      chunks.push(Buffer.from(c));
    }
    return { status: 200, body: Buffer.concat(chunks).toString("utf8"), etag: h("etag"), lastModified: h("last-modified") };
  }
  throw new IcalFetchError("Too many redirects (more than 3).");
}
