// Ask admin (help-tickets, owner's brief 2026-12-25, stage 1; migration 077): anyone signed in asks the admin from any page;
// the ticket keeps who, the role, the page, the text, the time and a status. "Help requests" (no built-in role: the admin)
// answers and closes; every change is an insert-only event; the asker sees only their own; the signal tells admins of a new
// question and the asker of an answer. A ticket never changes access. PGlite + the real routes (also in pnpm test:pg).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { validateQuestion, looksLikePhone, PHONE_WORDS, MAX_OPEN } from "../lib/helpTickets";
import { AREA, ROUTE_ACCESS } from "../lib/access";

const dir = fileURLToPath(new URL("../../../../db/migrations/", import.meta.url));
const MIGS = ["007_supplier_payments.sql", ...readdirSync(dir).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort(), "077_help_tickets.sql"]; // 077 twice: idempotent
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
const n = async (t: string, where = "true") => (await q(`SELECT count(*)::int AS n FROM ${t} WHERE ${where}`))[0].n as number;
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const ask = (who: string, text: string, page = "/suppliers?tab=bills", pageTitle = "Suppliers") => api(who, "POST", "/help-tickets", { text, page, pageTitle });

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(readFileSync(dir + f, "utf8"));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["staff", "staff"], ["chef", "head_chef"], ["desk", "reception"], ["hk", "housekeeping"], ["ird", "ird"], ["sup", "supervisor"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("the checks (no database)", () => {
  it("a question needs words; a phone number is refused; the page is a path inside the app", () => {
    expect(validateQuestion({ text: "hi" })).toEqual({ error: expect.stringMatching(/a few words/) });
    expect(validateQuestion({ text: "Call the guest on 9841234567 about the bill" })).toEqual({ error: PHONE_WORDS });
    for (const p of ["9841234567", "+977 984-123-4567", "phone 980 123 4567."]) expect(looksLikePhone(p), p).toBe(true);
    for (const p of ["bill PJ-2083/84-00001", "Rs 12,500 for 3 kg", "room 402", "2083/84-00012"]) expect(looksLikePhone(p), p).toBe(false);
    expect(validateQuestion({ text: "How do I add a supplier?", page: "https://evil.example" })).toMatchObject({ page: "/" });
    expect(validateQuestion({ text: "How do I add a supplier?", page: "//evil.example" })).toMatchObject({ page: "/" });
  });
  it("the board is a grid area no built-in role holds; asking is open to every login", () => {
    const a = AREA.get("tickets")!;
    expect(a.view).toEqual([]); expect(a.edit).toEqual([]);
    for (const k of ["POST /help-tickets", "GET /help-tickets/mine", "POST /help-tickets/seen", "GET /help-tickets/signal"]) expect(ROUTE_ACCESS[k], k).toBe("signedIn");
    expect(ROUTE_ACCESS["GET /help-tickets"]).toEqual({ areas: ["tickets"], action: "view" });
    expect(ROUTE_ACCESS["POST /help-tickets/:id/answer"]).toEqual({ areas: ["tickets"], action: "change" });
  });
});

describe("migration 077", () => {
  it("the tables, the checks, row history and the TRUNCATE guard; never deleted, the events insert-only for the app role", async () => {
    expect((await q(`SELECT tgname FROM pg_trigger WHERE tgrelid IN ('help_tickets'::regclass, 'help_ticket_events'::regclass) AND NOT tgisinternal ORDER BY 1`)).map(r => r.tgname))
      .toEqual(["help_ticket_events_no_truncate", "help_ticket_events_row_history", "help_tickets_no_truncate", "help_tickets_row_history"]);
    await expect(ctx.client.query("TRUNCATE help_tickets CASCADE")).rejects.toThrow();
    await expect(ctx.client.query("TRUNCATE help_ticket_events")).rejects.toThrow();
    await expect(ctx.client.query(`INSERT INTO help_tickets (asked_by_id, asked_by, asked_role, page, text, status) VALUES (1, 'x', 'staff', '/', 'hello', 'pending')`)).rejects.toThrow();
    await expect(ctx.client.query(`INSERT INTO help_tickets (asked_by_id, asked_by, asked_role, page, text) VALUES (1, 'x', 'staff', '/', '   ')`)).rejects.toThrow();
    const role = readFileSync(fileURLToPath(new URL("../../../../db/roles/app_role.sql", import.meta.url)), "utf8");
    const list = (name: string) => role.match(new RegExp(`${name} text\\[\\] := ARRAY\\[([^\\]]+)\\]`))![1];
    expect(list("insert_only")).toMatch(/'help_ticket_events'/);
    expect(list("no_delete")).toMatch(/'help_tickets'/);
  });
});

describe("asking", () => {
  it("every login but the IRD officer asks, reception and housekeeping too; the ticket keeps who, role, page, text, time, open", async () => {
    for (const who of ["staff", "chef", "desk", "hk", "acct", "sup"]) {
      const r = await ask(who, `How do I do this as ${who}?`);
      expect(r.status, `${who}: ${JSON.stringify(r.body)}`).toBe(201);
    }
    expect((await ask("ird", "How do I export the registers?")).status).toBe(403);
    const [t] = await q(`SELECT asked_by, asked_role, page, page_title, text, status, created_at FROM help_tickets WHERE asked_by = 'desk'`);
    expect(t).toMatchObject({ asked_by: "desk", asked_role: "reception", page: "/suppliers?tab=bills", page_title: "Suppliers", text: "How do I do this as desk?", status: "open" });
    expect(t.created_at).toBeTruthy();
    expect(await n("help_ticket_events", "kind = 'asked'")).toBe(6);
    // the activity line is written after the answer has gone out, so it is waited for, not read at once
    await vi.waitFor(async () => expect(await n("activity_log", "page = 'tickets' AND what LIKE 'Asked the admin%'")).toBe(6), { timeout: 15000, interval: 50 });
  });
  it("refused without words or with a phone number; nothing is saved", async () => {
    const before = await n("help_tickets");
    expect((await ask("staff", "")).body.error).toMatch(/a few words/);
    expect((await ask("staff", "Guest 9812345678 wants a refund")).body.error).toBe(PHONE_WORDS);
    expect(await n("help_tickets")).toBe(before);
  });
  it("a person sees only their own questions; the board is refused to every built-in role but the admin", async () => {
    const mine = await api("staff", "GET", "/help-tickets/mine");
    expect(mine.status).toBe(200);
    expect(mine.body.tickets.map((t: any) => t.askedBy)).toEqual(["staff"]);
    for (const who of ["staff", "chef", "acct", "sup", "desk"]) expect((await api(who, "GET", "/help-tickets")).status, who).toBe(403);
    const id = (await q(`SELECT id FROM help_tickets WHERE asked_by = 'staff'`))[0].id;
    expect((await api("sup", "POST", `/help-tickets/${id}/answer`, { answer: "x" })).status).toBe(403);
  });
  it("at most so many open questions per person", async () => {
    await q(`INSERT INTO help_tickets (asked_by_id, asked_by, asked_role, page, text) SELECT (SELECT id FROM users WHERE username = 'chef'), 'chef', 'head_chef', '/', 'q ' || g FROM generate_series(1, ${MAX_OPEN - 1}) g`);
    const r = await ask("chef", "One more question please");
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(new RegExp(`You have ${MAX_OPEN} questions still waiting`));
  });
});

describe("the board, the answer and the notifications", () => {
  let id = 0;
  it("the admin's signal counts the open questions; the board filters by status, role and words", async () => {
    const s = await api("admin", "GET", "/help-tickets/signal");
    expect(s.body.open).toBe(await n("help_tickets", "status = 'open'"));
    expect(s.body.lastOpenId).toBe((await q(`SELECT max(id) AS m FROM help_tickets`))[0].m);
    expect((await api("staff", "GET", "/help-tickets/signal")).body).toEqual({ answered: 0, open: null, lastOpenId: null, reprints: { last: 0, ready: 0, rejected: 0, waiting: null, lastAsked: null } }); // 085: reprints
    const b = await api("admin", "GET", "/help-tickets?status=open&role=reception");
    expect(b.status).toBe(200);
    expect(b.body.tickets.map((t: any) => t.askedBy)).toEqual(["desk"]);
    expect(b.body.tickets[0]).toMatchObject({ roleName: "Reception", page: "/suppliers?tab=bills", pageTitle: "Suppliers", status: "open" });
    expect(b.body).toMatchObject({ canChange: true, canChangeAccess: true });
    expect((await api("admin", "GET", "/help-tickets?status=all&q=as%20staff")).body.tickets.map((t: any) => t.askedBy)).toEqual(["staff"]);
    id = b.body.tickets[0].id;
  });
  it("an answer: status answered, an event, the asker's signal; opening their questions marks it seen", async () => {
    const r = await api("admin", "POST", `/help-tickets/${id}/answer`, { answer: "Ask the accountant to enter it; reception does not record bills." });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({ status: "answered", answeredBy: "admin" });
    expect((await api("desk", "GET", "/help-tickets/signal")).body.answered).toBe(1);
    const mine = await api("desk", "GET", "/help-tickets/mine");
    expect(mine.body.tickets[0]).toMatchObject({ answer: "Ask the accountant to enter it; reception does not record bills.", unseen: true });
    expect((await api("desk", "POST", "/help-tickets/seen")).status).toBe(200);
    expect((await api("desk", "GET", "/help-tickets/signal")).body.answered).toBe(0);
  });
  it("changing the answer keeps the old one in the history; close; a closed question is not answered again", async () => {
    expect((await api("admin", "POST", `/help-tickets/${id}/answer`, { answer: "The accountant enters supplier bills." })).status).toBe(200);
    const [ev] = await q(`SELECT kind, answer_before, text FROM help_ticket_events WHERE ticket_id = ${id} AND kind = 'answer_changed'`);
    expect(ev).toEqual({ kind: "answer_changed", answer_before: "Ask the accountant to enter it; reception does not record bills.", text: "The accountant enters supplier bills." });
    expect((await api("desk", "GET", "/help-tickets/signal")).body.answered).toBe(1); // the new answer is news again
    expect((await api("admin", "POST", `/help-tickets/${id}/close`)).body).toMatchObject({ status: "closed", closedBy: "admin" });
    expect((await api("admin", "POST", `/help-tickets/${id}/answer`, { answer: "again" })).status).toBe(409);
    expect((await api("admin", "POST", `/help-tickets/${id}/close`)).status).toBe(409);
    const b = await api("admin", "GET", "/help-tickets?status=closed");
    expect(b.body.tickets[0].events.map((e: any) => e.kind)).toEqual(["asked", "answered", "answer_changed", "closed"]);
    expect(await n("row_history", "table_name = 'help_tickets'")).toBeGreaterThan(0);
  });
  it("a role given Help requests (view only) sees the board but does not answer", async () => {
    const bundle = await api("admin", "POST", "/auth/bundles", { name: "Read questions", grants: { tickets: ["view"] } });
    expect(bundle.status, JSON.stringify(bundle.body)).toBe(200);
    const role = await api("admin", "POST", "/auth/roles", { name: "Question reader" });
    expect((await api("admin", "PUT", `/auth/roles/${role.body.key}/bundles`, { bundleIds: [bundle.body.id], confirmWarnings: true })).status).toBe(200);
    const { signToken } = await import("../lib/auth");
    const [u] = await ctx.db.insert(usersTable).values({ username: "reader", passwordHash: "x", role: role.body.key }).returning();
    tokens.reader = signToken({ id: u.id, username: "reader", role: role.body.key, tokenVersion: 0 });
    const b = await api("reader", "GET", "/help-tickets");
    expect(b.status).toBe(200);
    expect(b.body).toMatchObject({ canChange: false, canChangeAccess: false });
    const open = b.body.tickets[0].id;
    expect((await api("reader", "POST", `/help-tickets/${open}/answer`, { answer: "x" })).status).toBe(403);
    expect((await api("reader", "GET", "/help-tickets/signal")).body.open).toBeGreaterThan(0);
  });
});

describe("a ticket never changes access", () => {
  it("answering with access words, or extra fields, changes no role, bundle or grid row", async () => {
    const snap = async () => ({ roleBundles: await n("role_bundles"), areas: await n("access_bundle_areas"), actions: await n("access_bundle_actions"), grid: await n("role_area_access"), users: await q(`SELECT username, role FROM users ORDER BY id`) });
    const before = await snap();
    const [{ id }] = await q(`SELECT id FROM help_tickets WHERE asked_by = 'staff'`);
    const r = await api("admin", "POST", `/help-tickets/${id}/answer`, { answer: "Give staff Purchase bills: Edit", role: "admin", grants: { purchases: ["view", "edit"] }, bundleIds: [1] });
    expect(r.status).toBe(200);
    expect(await snap()).toEqual(before);
    const staffMe = await api("staff", "GET", "/auth/me");
    expect(staffMe.body.access?.purchases?.edit ?? false).toBe(false);
  });
});
