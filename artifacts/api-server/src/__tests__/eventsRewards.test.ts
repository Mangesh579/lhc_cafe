// Events rewards (owner, 2026-12-13; migration 052) on the real routes (PGlite, every migration): the public list, the admin's
// edits, a claim summed across platforms, the one-time rule, a reused link, the 3-week window, the unticked checks, giving the
// reward on a bill (combo and the drink up to its max price, as a discount like the loyalty reward), and voiding.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

process.env.UPLOAD_DIR = mkdtempSync(join(tmpdir(), "event-proofs-"));
const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));

import { usersTable, menuItemsTable, menuCategoriesTable, loyaltyCustomersTable, cafeTablesTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";

let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
let sign: () => void = () => {};
const setNow = (day: string, hh = "06:00") => { vi.setSystemTime(new Date(`${day}T${hh}:00Z`)); sign(); };
const ids: Record<string, number> = {};
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ok = async (who: string, method: string, path: string, body?: unknown) => { const r = await api(who, method, path, body); expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBeLessThan(300); return r.body; };
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];

const day = (n: number) => { const x = new Date("2026-12-16T00:00:00Z"); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8ffff3f0005fe02fea7d6a4b10000000049454e44ae426082", "hex");
async function proof(who = "staff") {
  const r = await fetch(base + "/events/proofs?name=post.png", { method: "POST", headers: { "content-type": "image/png", Authorization: `Bearer ${tokens[who]}` }, body: PNG });
  return await r.json();
}
const ticks = { tagsUs: true, mentionsUs: true, withinWindow: true };
const claim = async (who: string, body: any, withProof = true) => api(who, "POST", "/events/claims", { checks: ticks, postDate: day(-5), ...body, ...(withProof ? { proof: await proof() } : {}) });

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  ctx = await freshDb();
  const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
  for (const f of readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort()) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  const users: [string, number][] = [];
  for (const role of ["admin", "supervisor", "staff", "accountant"]) { const [u] = await ctx.db.insert(usersTable).values({ username: role, passwordHash: "x", role }).returning(); users.push([role, u.id]); }
  sign = () => { for (const [role, id] of users) tokens[role] = signToken({ id, username: role, role, tokenVersion: 0 }); };
  setNow("2026-12-16", "06:00");
  const [food] = await ctx.db.insert(menuCategoriesTable).values({ name: "Combos", revenueKind: "food" }).returning();
  const [drinks] = await ctx.db.insert(menuCategoriesTable).values({ name: "Drinks", revenueKind: "beverage" }).returning();
  for (const [k, name, price, cat] of [["bigbite", "The Big Bite Combo", "450", food.id], ["double", "Double Trouble Combo", "600", food.id], ["crunch", "Double Crunch Combo", "800", food.id],
    ["lemon", "Lemon Iced Tea", "180", drinks.id], ["frappe", "Mocha Frappe", "320", drinks.id]] as const)
    [{ id: ids[k] }] = await ctx.db.insert(menuItemsTable).values({ name, price, categoryId: cat }).returning();
  [{ id: ids.asha }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Asha", phone: "9800000011" }).returning();
  [{ id: ids.bina }] = await ctx.db.insert(loyaltyCustomersTable).values({ name: "Bina", phone: "9800000022" }).returning();
  [{ id: ids.t1 }] = await ctx.db.insert(cafeTablesTable).values({ tableNumber: 1, name: "Table 1", token: "tok1" }).returning();
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 300000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); vi.useRealTimers(); });

describe("rewards: the migration's list, the admin's edits, the public endpoint", () => {
  it("migration 052 seeds the owner's eight rewards and the rules; the admin links the free items; staff cannot edit", async () => {
    const { rewards, rules } = await ok("staff", "GET", "/events/rewards");
    expect(rewards.map((r: any) => [r.kind, r.threshold, r.drinkMaxPrice])).toEqual([["reel", 7000, null], ["reel", 10000, null], ["reel", 15000, null], ["reel", 20000, 200],
      ["post", 300, null], ["post", 400, null], ["post", 500, null], ["post", 600, 200]]);
    expect(rules).toMatch(/Legendary House Cafe at Pimbahal/);
    for (const r of rewards) ids[`r_${r.kind}_${r.threshold}`] = r.id;
    const link = { 7000: "bigbite", 10000: "double", 20000: "crunch", 300: "bigbite", 400: "double", 600: "crunch" } as Record<number, string>;
    for (const r of rewards) if (link[r.threshold]) await ok("admin", "PATCH", `/events/rewards/${r.id}`, { menuItemId: ids[link[r.threshold]] });
    expect((await api("staff", "PATCH", `/events/rewards/${ids.r_reel_7000}`, { name: "x" })).status).toBe(403);
    expect((await api("supervisor", "PUT", "/events/rules", { rules: "x" })).status).toBe(403);
    expect((await api("admin", "PATCH", `/events/rewards/${ids.r_reel_7000}`, { threshold: 10000 })).status).toBe(409);
    expect((await q("SELECT count(*)::int AS n FROM audit_log WHERE action = 'event reward changed'"))[0].n).toBe(6);
  });
  it("the QR page reads the active rewards and the rules from the server; an inactive one is left out", async () => {
    await ok("admin", "PATCH", `/events/rewards/${ids.r_reel_15000}`, { active: false });
    await ok("admin", "PUT", "/events/rules", { rules: "Tag us and mention Legendary House Cafe at Pimbahal." });
    const r = await fetch(base + "/public/events"); const j: any = await r.json();
    expect(r.status).toBe(200);
    expect(j.rules).toBe("Tag us and mention Legendary House Cafe at Pimbahal.");
    expect(j.rewards.map((x: any) => `${x.kind}:${x.threshold}`)).toEqual(["reel:7000", "reel:10000", "reel:20000", "post:300", "post:400", "post:500", "post:600"]);
    expect(Object.keys(j.rewards[0]).sort()).toEqual(["drinkMaxPrice", "kind", "name", "threshold"]); // no item ids or prices
  });
});

describe("How it works steps (migration 053)", () => {
  const SEED = ["Post a Reel or a Post on Facebook, TikTok or Instagram", 'Tag us and mention "Legendary House Cafe at Pimbahal"', "Show our staff within 3 weeks"];
  it("053 seeds today's three steps; staff read them; the public endpoint returns them", async () => {
    expect((await ok("staff", "GET", "/events/rewards")).steps).toEqual(SEED);
    expect(((await (await fetch(base + "/public/events")).json()) as any).steps).toEqual(SEED);
  });
  it("the admin saves an ordered list (trimmed, blanks dropped); the order is kept; audited with old and new", async () => {
    const steps = ["  Show our staff  ", "Post a Reel", "", "Tag us"];
    expect((await ok("admin", "PUT", "/events/steps", { steps })).steps).toEqual(["Show our staff", "Post a Reel", "Tag us"]);
    expect(((await (await fetch(base + "/public/events")).json()) as any).steps).toEqual(["Show our staff", "Post a Reel", "Tag us"]);
    await ok("admin", "PUT", "/events/steps", { steps: ["Tag us", "Post a Reel", "Show our staff"] }); // reordered
    expect((await ok("staff", "GET", "/events/rewards")).steps).toEqual(["Tag us", "Post a Reel", "Show our staff"]);
    const a = await q("SELECT username, detail FROM audit_log WHERE action = 'event steps changed' ORDER BY id");
    expect(a).toHaveLength(2);
    expect(JSON.parse(a[1].detail)).toEqual({ old: ["Show our staff", "Post a Reel", "Tag us"], new: ["Tag us", "Post a Reel", "Show our staff"] });
    expect(a[1].username).toBe("admin");
    expect((await q("SELECT rules FROM event_settings"))[0].rules).toBe("Tag us and mention Legendary House Cafe at Pimbahal."); // the rules untouched
  });
  it("limits: 1 to 8 steps, each up to 140 characters, a list; only the admin; a refusal changes nothing", async () => {
    const bad = async (who: string, body: unknown, status: number, words?: RegExp) => {
      const r = await api(who, "PUT", "/events/steps", body);
      expect(r.status).toBe(status);
      if (words) expect(r.body.error).toMatch(words);
    };
    await bad("admin", { steps: Array.from({ length: 9 }, (_, k) => `Step ${k}`) }, 400, /At most 8/);
    await bad("admin", { steps: ["ok", "x".repeat(141)] }, 400, /Step 2 is 141 characters/);
    await bad("admin", { steps: ["  ", ""] }, 400, /at least one/);
    await bad("admin", { steps: "Post a Reel" }, 400, /list/);
    await bad("supervisor", { steps: ["x"] }, 403);
    expect((await ok("admin", "PUT", "/events/steps", { steps: Array.from({ length: 8 }, () => "x".repeat(140)) })).steps).toHaveLength(8);
    await ok("admin", "PUT", "/events/steps", { steps: ["Tag us", "Post a Reel", "Show our staff"] });
    expect((await ok("staff", "GET", "/events/rewards")).steps).toEqual(["Tag us", "Post a Reel", "Show our staff"]);
  });
});

describe("verifying a claim", () => {
  it("views add up across platforms: Instagram 4,000 + TikTok 3,500 = 7,500 reaches The Big Bite Combo", async () => {
    const body = { customerId: ids.asha, kind: "reel", entries: [{ platform: "instagram", link: "https://www.instagram.com/reel/AbC123/?igsh=xyz", count: 4000 }, { platform: "tiktok", link: "tiktok.com/@asha/video/111", count: 3500 }] };
    const chk = await ok("staff", "POST", "/events/claims/check", { ...body, checks: ticks, postDate: day(-5) });
    expect([chk.total, chk.reward.name, chk.ok]).toEqual([7500, "The Big Bite Combo", true]);
    const c = await claim("staff", body);
    expect(c.status).toBe(201);
    ids.c1 = c.body.id;
    const [row] = await q(`SELECT verified_by, total, proof_mime, (SELECT count(*)::int FROM event_claim_entries WHERE claim_id = ${ids.c1}) AS n FROM event_claims WHERE id = ${ids.c1}`);
    expect(row).toMatchObject({ verified_by: "staff", total: 7500, proof_mime: "image/png", n: 2 });
    expect((await fetch(`${base}/events/claims/${ids.c1}/proof`, { headers: { Authorization: `Bearer ${tokens.staff}` } })).status).toBe(200);
  });
  it("the highest reward the total reaches: 12,000 views give Double Trouble, not The Big Bite", async () => {
    const chk = await ok("staff", "POST", "/events/claims/check", { customerId: ids.bina, kind: "reel", checks: ticks, postDate: day(-1), entries: [{ platform: "facebook", link: "https://www.facebook.com/watch?v=999", count: 12000 }] });
    expect(chk.reward.name).toBe("Double Trouble Combo");
  });
  it("each reward once per person: Asha's second Big Bite is refused; a bigger post still earns the next reward", async () => {
    const again = await claim("staff", { customerId: ids.asha, kind: "reel", entries: [{ platform: "facebook", link: "https://facebook.com/reel/222", count: 8000 }] });
    expect([again.status, again.body.error]).toEqual([400, "Asha has already claimed The Big Bite Combo (each reward once per person)."]);
    const post = await claim("staff", { customerId: ids.asha, kind: "post", entries: [{ platform: "instagram", link: "https://instagram.com/p/PostOne", count: 650 }] });
    expect(post.status).toBe(201); ids.c2 = post.body.id;
    expect((await ok("staff", "GET", "/events/guests?phone=9800000011"))[0].claimedRewardIds.sort()).toEqual([ids.r_reel_7000, ids.r_post_600].sort());
  });
  it("a post link is used once by anyone, however it is written", async () => {
    const r = await claim("staff", { customerId: ids.bina, kind: "reel", entries: [{ platform: "instagram", link: "instagram.com/reel/AbC123", count: 9000 }] });
    expect(r.status).toBe(400); expect(r.body.problems.join(" ")).toMatch(/already used \(claim #\d+\)/);
  });
  it("the 3 weeks: 21 days after posting is allowed, 22 is refused; a future date too", async () => {
    const e = (l: string) => [{ platform: "tiktok", link: `https://www.tiktok.com/@bina/video/${l}`, count: 7100 }];
    expect((await ok("staff", "POST", "/events/claims/check", { customerId: ids.bina, kind: "reel", checks: ticks, postDate: day(-21), entries: e("1") })).ok).toBe(true);
    const late = await claim("staff", { customerId: ids.bina, kind: "reel", postDate: day(-22), entries: e("2") });
    expect([late.status, late.body.error]).toEqual([400, `The 3 weeks have passed: posted on ${day(-22)}, 22 days ago (the goal must be reached within 21 days).`]);
    expect((await claim("staff", { customerId: ids.bina, kind: "reel", postDate: day(1), entries: e("3") })).body.error).toMatch(/after today/);
  });
  it("every check must be ticked, the screenshot added, and the total must reach a goal", async () => {
    const base0 = { customerId: ids.bina, kind: "post", entries: [{ platform: "facebook", link: "https://www.facebook.com/bina/posts/77", count: 320 }] };
    expect((await claim("staff", { ...base0, checks: { ...ticks, mentionsUs: false } })).body.error).toMatch(/mentions "Legendary House Cafe at Pimbahal"/);
    expect((await claim("staff", base0, false)).body.error).toBe("Add a screenshot of the post.");
    expect((await claim("staff", { ...base0, entries: [{ ...base0.entries[0], count: 120 }] })).body.error).toMatch(/does not reach the first goal \(300\)/);
    expect((await claim("accountant", base0)).status).toBe(403); // the Events area: not the accountant's by default
  });
});

describe("giving the reward on a bill, then voiding", () => {
  it("the combo must be on the unpaid bill; its price comes off like the loyalty reward item", async () => {
    const o = await ok("staff", "POST", "/orders", { tableId: ids.t1, loyaltyCustomerId: ids.asha, items: [{ menuItemId: ids.lemon, quantity: 1 }], confirmDuplicate: true });
    ids.o1 = o.id;
    expect((await api("staff", "POST", `/events/claims/${ids.c1}/give`, { orderId: ids.o1 })).body.error).toMatch(/Add the free item to this bill first/);
    await ok("staff", "POST", "/orders", { tableId: ids.t1, items: [{ menuItemId: ids.bigbite, quantity: 1 }], confirmDuplicate: true }); // a new KOT on the same bill
    const g = await ok("staff", "POST", `/events/claims/${ids.c1}/give`, { orderId: ids.o1 });
    expect([g.amount, g.total]).toEqual([450, 180]);
    const [ord] = await q(`SELECT total_amount, discount_amount, notes FROM orders WHERE id = ${ids.o1}`);
    expect(ord).toMatchObject({ total_amount: "180.00", discount_amount: "450.00" });
    expect(ord.notes).toMatch(/Event reward \(claim #\d+, The Big Bite Combo\): 1 x The Big Bite Combo \(Rs\. 450\.00\)/);
    expect((await api("staff", "POST", `/events/claims/${ids.c1}/give`, { orderId: ids.o1 })).body.error).toMatch(/already given/);
  });
  it("the +drink reward: the drink must be on the bill and cost no more than its max price", async () => {
    const o = await ok("staff", "POST", "/orders", { loyaltyCustomerId: ids.asha, items: [{ menuItemId: ids.crunch, quantity: 1 }, { menuItemId: ids.frappe, quantity: 1 }, { menuItemId: ids.lemon, quantity: 1 }], confirmDuplicate: true });
    expect((await api("staff", "POST", `/events/claims/${ids.c2}/give`, { orderId: o.id })).body.error).toMatch(/Pick the drink \(up to Rs\. 200\)/);
    expect((await api("staff", "POST", `/events/claims/${ids.c2}/give`, { orderId: o.id, drinkMenuItemId: ids.frappe })).body.error).toMatch(/Mocha Frappe costs Rs\. 320\.00, above the Rs\. 200\.00/);
    expect((await api("staff", "POST", `/events/claims/${ids.c2}/give`, { orderId: o.id, drinkMenuItemId: ids.crunch })).body.error).toMatch(/must be an item on this bill|not a drink/);
    const g = await ok("staff", "POST", `/events/claims/${ids.c2}/give`, { orderId: o.id, drinkMenuItemId: ids.lemon });
    expect([g.amount, g.total]).toEqual([980, 320]);
    ids.o2 = o.id;
  });
  it("voiding is the admin's, with a reason: an unpaid bill gets the price back; the reward and the link are free again", async () => {
    expect((await api("supervisor", "POST", `/events/claims/${ids.c1}/void`, { reason: "x" })).status).toBe(403);
    expect((await api("admin", "POST", `/events/claims/${ids.c1}/void`, {})).body.error).toBe("Give the reason.");
    const v = await ok("admin", "POST", `/events/claims/${ids.c1}/void`, { reason: "The post was deleted the next day" });
    expect(v.reversed).toBe(true);
    const [ord] = await q(`SELECT total_amount, discount_amount FROM orders WHERE id = ${ids.o1}`);
    expect(ord).toMatchObject({ total_amount: "630.00", discount_amount: "0.00" });
    const again = await claim("staff", { customerId: ids.asha, kind: "reel", entries: [{ platform: "instagram", link: "https://www.instagram.com/reel/AbC123/", count: 7000 }] });
    expect(again.status).toBe(201); // the same reward and the same link, free again
    expect((await q("SELECT count(*)::int AS n FROM audit_log WHERE action = 'event claim voided'"))[0].n).toBe(1);
  });
  it("a paid bill keeps its reward: voiding the claim frees the reward but does not touch the paid invoice", async () => {
    await ok("staff", "PATCH", `/orders/${ids.o2}/payment`, { paymentStatus: "paid", payments: [{ mode: "cash", amount: 320 }] });
    const v = await ok("admin", "POST", `/events/claims/${ids.c2}/void`, { reason: "staff mistake" });
    expect(v.reversed).toBe(false);
    expect((await q(`SELECT total_amount, discount_amount FROM orders WHERE id = ${ids.o2}`))[0]).toMatchObject({ total_amount: "320.00", discount_amount: "980.00" });
  });
});
