// Accountant questions (accountant-board, owner's brief 2026-12-29; migration 081): who sees and who edits, the history of
// every edit, the seed (81 questions; a second run changes nothing), and the two files: what is in them and in which order.
// PGlite + the real routes (also in pnpm test:pg).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import type { AddressInfo } from "node:net";
import ExcelJS from "exceljs";

const holder = vi.hoisted(() => ({ db: null as any }));
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const db = new Proxy({}, { get: (_t, k) => { const v = holder.db[k]; return typeof v === "function" ? v.bind(holder.db) : v; } });
  return { ...actual, db };
});

import { usersTable } from "@workspace/db";
import { freshDb } from "./pgliteDb";
import { AREA, ROUTE_ACCESS } from "../lib/access";
import { NEPALI_NOTE, validateAnswer, validateQuestion } from "../lib/accountantQuestions";

const root = (p: string) => fileURLToPath(new URL(`../../../../${p}`, import.meta.url));
const mig = (f: string) => readFileSync(root(`db/migrations/${f}`), "utf8");
const M081 = "081_accountant_questions.sql";
const MIGS = ["007_supplier_payments.sql", ...readdirSync(root("db/migrations")).filter(f => /^\d{3}_.*\.sql$/.test(f) && f >= "013").sort()];
let ctx: Awaited<ReturnType<typeof freshDb>>;
let server: any, base = "";
const tokens: Record<string, string> = {};
const q = async (s: string) => ((await ctx.client.query(s)) as any).rows as any[];
async function api(who: string, method: string, path: string, body?: unknown) {
  const r = await fetch(base + path, { method, headers: { "content-type": "application/json", Authorization: `Bearer ${tokens[who]}` }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => null) as any };
}
const file = async (who: string, path: string) => {
  const r = await fetch(base + path, { headers: { Authorization: `Bearer ${tokens[who]}` } });
  return { status: r.status, name: r.headers.get("content-disposition"), buf: Buffer.from(await r.arrayBuffer()) };
};
const board = async () => (await api("admin", "GET", "/accountant-questions")).body.questions as any[];
const byCode = async (code: string) => (await board()).find(x => x.code === code);
// the table of an Excel file as text rows, from its heading row down
async function table(buf: Buffer) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf as any);
  const all: string[][] = [];
  wb.worksheets[0].eachRow({ includeEmpty: true }, r => { all.push((r.values as any[]).slice(1).map(v => v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v))); });
  const h = all.findIndex(r => r[0] === "No.");
  return { ws: wb.worksheets[0], head: all[h], above: all.slice(0, h).flat().join("\n"), rows: all.slice(h + 1).filter(r => /^\d+$/.test(r[0] ?? "")).map(r => Object.fromEntries(all[h].map((k, i) => [k, r[i] ?? ""]))) };
}

beforeAll(async () => {
  ctx = await freshDb();
  for (const f of MIGS) await ctx.client.exec(mig(f));
  holder.db = ctx.db;
  const { signToken } = await import("../lib/auth");
  for (const [username, role] of [["admin", "admin"], ["acct", "accountant"], ["sup", "supervisor"], ["staff", "staff"], ["chef", "head_chef"], ["barista", "head_barista"], ["desk", "reception"], ["hk", "housekeeping"], ["ird", "ird"]]) {
    const [u] = await ctx.db.insert(usersTable).values({ username, passwordHash: "x", role }).returning();
    tokens[username] = signToken({ id: u.id, username, role, tokenVersion: 0 });
  }
  const { default: app } = await import("../app");
  await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
}, 240000);
afterAll(async () => { await new Promise(r => server?.close(r)); await ctx?.client.close(); });

describe("the seed", () => {
  it("every question of the documents, with their own numbers and English wording", async () => {
    const rows = await board();
    const n = (k: number, p: string) => Array.from({ length: k }, (_, i) => `${p}${i + 1}`);
    expect(rows.map(r => r.code).sort()).toEqual([...n(19, "VAT-Q"), ...n(4, "VAT-O"), ...n(31, "CAFE-Q"), ...n(19, "PUR-Q"), ...n(5, "PUR-O"), ...n(3, "JNL-Q")].sort());
    // the wording is the documents' own: every word of the question is in its line there (the two "for each" endings are ours)
    const words = (s: string) => s.replace(/\*\*/g, "").replace(/\s+/g, " ").replace(/ Yes or no for each\.$/, "").trim();
    const read = (f: string) => readFileSync(root(`docs/design/${f}.md`), "utf8"), vat = read("vat-return-and-fees"), pur = read("sulimha-purchases-posting"), cafe = words(readFileSync(root("docs/design/cafe-under-sulimha.md"), "utf8").split("## 5. Questions")[1]);
    for (const r of rows.filter(r => r.code.startsWith("CAFE-"))) expect(cafe, r.code).toContain(`${r.code.slice(6)}. ${r.questionEn}`);
    const handoff = words(readFileSync(root("docs/HANDOFF.md"), "utf8"));
    for (const r of rows.filter(r => r.code.startsWith("JNL-"))) expect(handoff, r.code).toContain(`${r.code} ${r.questionEn}`);
    for (const r of rows.filter(r => !/^(CAFE|JNL)-/.test(r.code) && !["VAT-Q9", "VAT-Q13", "VAT-O1", "VAT-Q19", "PUR-Q2"].includes(r.code))) {
      const line = (r.code.startsWith("PUR-") ? pur : vat).split("\n").find(l => l.replace(/\*/g, "").startsWith(`| ${r.code.slice(4)} |`));
      expect(words(line ?? ""), r.code).toContain(words(r.questionEn));
    }
    // PUR-Q2 names the 14 accounts itself (the document only points at its section 2.2)
    const q2 = rows.find(r => r.code === "PUR-Q2").questionEn, accounts = [...pur.split("### 2.2")[1].split("### 2.3")[0].matchAll(/^\| (S\d{4}) \| ([^|]+) \|/gm)];
    expect(accounts).toHaveLength(14);
    for (const [, code, name] of accounts) expect(q2).toContain(`${code} ${name}`);
  });
  it("the owner's are owner decisions; groups, days and the next sheet as the owner asked; Nepali on every question", async () => {
    const rows = await board();
    const owners = rows.filter(r => r.area === "owner");
    expect(owners.map(r => r.code).sort()).toEqual([...Array.from({ length: 13 }, (_, i) => `CAFE-Q${i + 1}`), "VAT-O1", "VAT-O2", "VAT-O3", "VAT-O4", "PUR-O1", "PUR-O2", "PUR-O3", "PUR-O4", "PUR-O5"].sort());
    expect(rows.filter(r => r.status === "owner_decision").map(r => r.code)).toEqual(owners.map(r => r.code));
    const codes = (g: string) => rows.filter(r => r.grp === g).map(r => r.code);
    expect(codes("before_2_jan")).toEqual(["VAT-Q19"]);
    expect(codes("before_15_jan")).toEqual(["CAFE-Q14", "VAT-O1", "CAFE-Q15", "CAFE-Q16", "CAFE-Q18", "VAT-Q1", "VAT-Q2", "PUR-Q1", "PUR-Q15", "JNL-Q1", "JNL-Q2", "JNL-Q3"]);
    expect(codes("before_13_feb").filter(c => !c.startsWith("CAFE-"))).toEqual(["VAT-O4", "PUR-Q2", "PUR-Q3", "PUR-Q8", "PUR-Q11"]);
    expect(codes("later").filter(c => c.startsWith("PUR-"))).toHaveLength(18);
    expect(codes("later")).toEqual(expect.arrayContaining(["VAT-Q4", "VAT-Q5", "VAT-Q6", "VAT-Q8"]));
    expect(rows.filter(r => r.nextSheet).map(r => r.code)).toEqual(["VAT-Q19", "CAFE-Q14", "CAFE-Q15", "CAFE-Q16", "CAFE-Q18", "VAT-Q1", "VAT-Q2"]);
    // the four of release-2: open, off the next sheet, in the owner's groups
    for (const c of ["JNL-Q1", "JNL-Q2", "JNL-Q3"]) expect(rows.find(r => r.code === c)).toMatchObject({ area: "journal", grp: "before_15_jan", status: "open", nextSheet: false, sourceDoc: "docs/HANDOFF.md" });
    expect(rows.find(r => r.code === "CAFE-Q31")).toMatchObject({ area: "cafe_move", grp: "before_13_feb", status: "open", nextSheet: false, sourceSection: "5, question 31" });
    expect(rows.find(r => r.code === "PUR-O5")).toMatchObject({ sourceDoc: "docs/design/sulimha-purchases-posting.md", sourceSection: "11.2, O5", neededBy: null });
    expect(rows.find(r => r.code === "VAT-Q19").neededBy).toBe("2027-01-01");
    for (const r of rows) { expect(r.questionNe, r.code).toMatch(/[\u0900-\u097F]{3}/); expect(r.whyNe, r.code).toMatch(/[\u0900-\u097F]{3}/); expect(r.whyEn && r.ifNoAnswer && r.sourceSection, r.code).toBeTruthy(); }
  });
  it("the counts in the migration's own proof are right", async () => {
    const [, want] = /first run: (\d+\|\d+\|\d+\|\d+);/.exec(mig(M081))!;
    const [r] = await q(`SELECT count(*)::int a, (count(*) FILTER (WHERE status = 'owner_decision'))::int b, (count(*) FILTER (WHERE status = 'open'))::int c, (count(*) FILTER (WHERE next_sheet))::int d FROM accountant_questions`);
    expect([r.a, r.b, r.c, r.d].join("|")).toBe(want);
  });
});

describe("migration 081 again", () => {
  it("a second run keeps an edit, an answer, a retirement and the order, adds no row and no history", async () => {
    const a = await byCode("VAT-Q16"), b = await byCode("VAT-Q15"), c = await byCode("VAT-Q14");
    expect((await api("admin", "PATCH", `/accountant-questions/${a.id}`, { questionNe: "बदलिएको प्रश्न" })).status).toBe(200);
    expect((await api("admin", "POST", `/accountant-questions/${b.id}/answer`, { answer: "Yes" })).status).toBe(200);
    expect((await api("admin", "POST", `/accountant-questions/${c.id}/retire`)).status).toBe(200);
    const snap = async () => ({ rows: await q("SELECT * FROM accountant_questions ORDER BY id"), hist: await q("SELECT count(*)::int n FROM row_history WHERE table_name = 'accountant_questions'"), seq: await q("SELECT last_value::int v FROM accountant_questions_id_seq") });
    const before = await snap();
    await ctx.client.exec(mig(M081));
    expect(await snap()).toEqual(before);
    await api("admin", "POST", `/accountant-questions/${c.id}/restore`);
  });
  it("the guards: history and TRUNCATE triggers, the checks; never deleted by the app role", async () => {
    expect((await q(`SELECT tgname FROM pg_trigger WHERE tgrelid = 'accountant_questions'::regclass AND NOT tgisinternal ORDER BY 1`)).map(r => r.tgname)).toEqual(["accountant_questions_no_truncate", "accountant_questions_row_history"]);
    await expect(ctx.client.query("TRUNCATE accountant_questions")).rejects.toThrow();
    const bad = (set: string) => expect(ctx.client.query(`UPDATE accountant_questions SET ${set} WHERE code = 'VAT-Q3'`), set).rejects.toThrow();
    for (const set of ["status = 'answered'", "status = 'x'", "area = 'x'", "grp = 'x'", "answer_options = '{}'", "answer_options = '{maybe}'", "question_en = ' '", "retired_at = now()", "code = 'VAT-Q4'"]) await bad(set);
    const list = /no_delete text\[\] := ARRAY\[([^\]]+)\]/.exec(readFileSync(root("db/roles/app_role.sql"), "utf8"))![1];
    expect(list).toContain("'accountant_questions'");
  });
});

describe("who may", () => {
  it("see: the admin and the accountant; edit: the admin; nobody else either", async () => {
    expect(AREA.get("accountant_questions")).toMatchObject({ view: ["accountant"], edit: [] });
    for (const [k, s] of Object.entries(ROUTE_ACCESS).filter(([k]) => k.includes("/accountant-questions"))) expect((s as any).action, k).toBe(k.startsWith("GET") ? "view" : k === "POST /accountant-questions" ? "add" : "change");
    const id = (await byCode("VAT-Q3")).id;
    const reads = ["/accountant-questions", `/accountant-questions/${id}/history`, "/accountant-questions/export/sheet?format=pdf", "/accountant-questions/export/all"];
    const writes: [string, string, any][] = [["POST", "", { code: "X" }], ["PATCH", `/${id}`, { nextSheet: true }], ["POST", `/${id}/answer`, { answer: "Yes" }], ["POST", `/${id}/move`, { withId: id + 1 }], ["POST", `/${id}/retire`, {}], ["POST", `/${id}/restore`, {}]];
    for (const r of reads) expect((await file("acct", r)).status, r).toBe(200);
    expect((await api("acct", "GET", "/accountant-questions")).body.canEdit).toBe(false);
    for (const who of ["sup", "staff", "chef", "barista", "desk", "hk", "ird"]) for (const r of reads) expect((await file(who, r)).status, `${who} ${r}`).toBe(403);
    for (const who of ["acct", "sup", "staff", "chef", "barista", "desk", "hk", "ird"]) for (const [m, p, b] of writes) expect((await api(who, m, `/accountant-questions${p}`, b)).status, `${who} ${m} ${p}`).toBe(403);
    expect((await byCode("VAT-Q3"))).toMatchObject({ status: "open", nextSheet: false, retiredAt: null });
  }, 90000); // about 80 requests
  it("the admin gives a role both from the role editor", async () => {
    const bundle = await api("admin", "POST", "/auth/bundles", { name: "Accountant board", grants: { accountant_questions: ["view", "add", "change"] } });
    expect(bundle.status, JSON.stringify(bundle.body)).toBe(200);
    const role = await api("admin", "POST", "/auth/roles", { name: "Question keeper" });
    expect((await api("admin", "PUT", `/auth/roles/${role.body.key}/bundles`, { bundleIds: [bundle.body.id], confirmWarnings: true })).status).toBe(200);
    const { signToken } = await import("../lib/auth");
    const [u] = await ctx.db.insert(usersTable).values({ username: "keeper", passwordHash: "x", role: role.body.key }).returning();
    tokens.keeper = signToken({ id: u.id, username: "keeper", role: role.body.key, tokenVersion: 0 });
    expect((await api("keeper", "GET", "/accountant-questions")).body.canEdit).toBe(true);
    expect((await api("keeper", "PATCH", `/accountant-questions/${(await byCode("VAT-Q3")).id}`, { sourceSection: "7.1" })).status).toBe(200);
  });
});

describe("add, edit, answer, retire: every change keeps the old row", () => {
  it("the checks (no database)", () => {
    const ok = { code: "vat-q20", questionEn: "Is it?", area: "pack", grp: "later", answerOptions: ["text", "yes_no"] };
    expect(validateQuestion(ok, false)).toEqual({ values: { code: "VAT-Q20", questionEn: "Is it?", area: "pack", grp: "later", answerOptions: ["yes_no", "text"] } });
    for (const [over, m] of [[{ code: "a b" }, /code/], [{ questionEn: " " }, /in English/], [{ area: "x" }, /area/], [{ grp: "constructor" }, /group/], [{ answerOptions: [] }, /kind of answer/], [{ answerOptions: ["x"] }, /kind of answer/],
      [{ neededBy: "2027-13-01" }, /Needed by/], [{ neededBy: "2027-02-31" }, /Needed by/], [{ askedOn: "2999-01-01" }, /Asked on/], [{ status: "answered" }, /Use Answer/], [{ nextSheet: "yes" }, /yes or no/], [{ whyEn: "x".repeat(1001) }, /under 1000/]] as const) expect((validateQuestion({ ...ok, ...over }, false) as any).error, JSON.stringify(over).slice(0, 40)).toMatch(m);
    expect(validateQuestion({}, false)).toHaveProperty("error");
    expect(validateQuestion({ code: "NEW" }, true)).toEqual({ error: "The code of a question stays as it is." });
    expect(validateAnswer({ answer: " " }, "2026-12-29")).toHaveProperty("error");
    expect(validateAnswer({ answer: "Yes", answeredOn: "2026-12-30" }, "2026-12-29")).toHaveProperty("error");
    expect(validateAnswer({ answer: " Yes; 30 " }, "2026-12-29")).toEqual({ answer: "Yes; 30", answeredOn: "2026-12-29" });
  });
  it("a new question goes last; its code is used once", async () => {
    const r = await api("admin", "POST", "/accountant-questions", { code: "pack-1", questionEn: "Is the pack signed on every page?", area: "pack", grp: "later", answerOptions: ["yes_no"] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect((await board()).at(-1)).toMatchObject({ code: "PACK-1", status: "open", nextSheet: false, createdBy: "admin" });
    expect(await api("admin", "POST", "/accountant-questions", { code: "PACK-1", questionEn: "x", area: "pack", grp: "later", answerOptions: ["yes_no"] })).toMatchObject({ status: 409, body: { error: "The code PACK-1 is already used. Choose another." } });
  });
  it("edit, ask, answer, change the answer: the history names who, the old and the new value", async () => {
    const { id } = await byCode("PACK-1");
    await api("admin", "PATCH", `/accountant-questions/${id}`, { questionEn: "Is every page signed?", nextSheet: true });
    expect((await api("admin", "PATCH", `/accountant-questions/${id}`, { status: "asked" })).body.askedOn).toMatch(/^\d{4}-\d\d-\d\d$/);
    expect((await api("admin", "POST", `/accountant-questions/${id}/answer`, { answer: "Yes" })).body).toMatchObject({ status: "answered", answer: "Yes", answerBy: "admin", nextSheet: false });
    expect((await api("keeper", "POST", `/accountant-questions/${id}/answer`, { answer: "No; only the last page" })).body.answerBy).toBe("keeper");
    const h = (await api("acct", "GET", `/accountant-questions/${id}/history`)).body.history;
    expect(h.map((x: any) => x.by)).toEqual(["keeper", "admin", "admin", "admin"]);
    expect(h[0].changes).toEqual(expect.arrayContaining([{ field: "Answer", from: "Yes", to: "No; only the last page" }]));
    expect(h[1].changes).toEqual(expect.arrayContaining([{ field: "Status", from: "Asked", to: "Answered" }, { field: "On the next sheet", from: "Yes", to: "No" }]));
    expect(h[3].changes).toEqual(expect.arrayContaining([{ field: "Question (English)", from: "Is the pack signed on every page?", to: "Is every page signed?" }]));
    expect((await q(`SELECT old_row->>'question_en' AS was FROM row_history WHERE table_name = 'accountant_questions' AND row_key = '${id}' ORDER BY id LIMIT 1`))[0].was).toBe("Is the pack signed on every page?");
    expect((await q(`SELECT what FROM activity_log WHERE page = 'accountant_questions' AND username = 'keeper' ORDER BY id DESC LIMIT 1`))[0].what).toBe("Recorded the answer to the accountant question PACK-1");
  });
  it("retire: kept, off the sheet, not changed until it is brought back; there is no delete", async () => {
    const { id } = await byCode("PACK-1");
    await api("admin", "PATCH", `/accountant-questions/${id}`, { nextSheet: true });
    expect((await api("admin", "POST", `/accountant-questions/${id}/retire`)).body).toMatchObject({ retiredBy: "admin", nextSheet: false, answer: "No; only the last page" });
    for (const [m, p, b] of [["PATCH", "", { nextSheet: true }], ["POST", "/answer", { answer: "x" }], ["POST", "/retire", {}]] as const) expect((await api("admin", m, `/accountant-questions/${id}${p}`, b)).status, p).toBe(409);
    expect((await api("admin", "DELETE", `/accountant-questions/${id}`)).status).toBeGreaterThanOrEqual(403);
    expect((await api("admin", "POST", `/accountant-questions/${id}/restore`)).body.retiredAt).toBeNull();
    expect((await api("admin", "POST", `/accountant-questions/${id}/restore`)).status).toBe(409);
    for (const bad of ["0", "x", "999999", "99999999999"]) expect((await api("admin", "POST", `/accountant-questions/${bad}/retire`)).status, bad).toBe(404);
  });
});

describe("the order and the files", () => {
  const SHEET = ["VAT-Q19", "CAFE-Q14", "CAFE-Q15", "CAFE-Q16", "CAFE-Q18", "VAT-Q1", "VAT-Q2"];
  const sheet = async () => table((await file("admin", "/accountant-questions/export/sheet?format=xlsx")).buf);
  it("the sheet (Excel): only the ticked ones, in the admin's order, both languages, the answer space, the day; one A4 page", async () => {
    const t = await sheet();
    expect(t.head).toEqual(["No.", "Code", "Question", "Question in Nepali", "Answer", "Needed by (BS)", "Needed by (AD)"]);
    expect(t.rows.map(r => r.Code)).toEqual(SHEET);
    expect(t.rows.map(r => r["No."])).toEqual(SHEET.map((_, i) => String(i + 1)));
    const q19 = await byCode("VAT-Q19");
    expect(t.rows[0]).toMatchObject({ Question: q19.questionEn, "Question in Nepali": q19.questionNe, Answer: "☐ Yes   ☐ No", "Needed by (AD)": "2027-01-01" });
    expect(t.rows[1].Answer).toBe("☐ Yes   ☐ No\nDate: ____________");
    expect(t.above).toContain(NEPALI_NOTE);
    expect(t.ws.pageSetup).toMatchObject({ paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 1 });
  });
  it("moving a question changes the board and the sheet", async () => {
    const [a, b] = await board();
    expect((await api("admin", "POST", `/accountant-questions/${b.id}/move`, { withId: a.id })).status).toBe(200);
    expect((await board()).slice(0, 2).map(x => x.code)).toEqual(["CAFE-Q14", "VAT-Q19"]);
    expect((await sheet()).rows.slice(0, 3).map(r => r.Code)).toEqual(["CAFE-Q14", "VAT-Q19", "CAFE-Q15"]);
    for (const body of [{}, { withId: b.id }, { withId: "x" }]) expect((await api("admin", "POST", `/accountant-questions/${b.id}/move`, body)).status).toBe(400);
    expect((await api("admin", "POST", `/accountant-questions/${b.id}/move`, { withId: 999999 })).status).toBe(404);
    await api("admin", "POST", `/accountant-questions/${a.id}/move`, { withId: b.id });
    expect((await board()).slice(0, 2).map(x => x.code)).toEqual(["VAT-Q19", "CAFE-Q14"]);
    const orders = (await board()).map(x => x.sortOrder); expect(new Set(orders).size).toBe(orders.length);
  });
  it("the sheet (PDF): one page, the Nepali font embedded, nothing drawn as a question mark box", async () => {
    const f = await file("acct", "/accountant-questions/export/sheet?format=pdf");
    expect(f.status).toBe(200); expect(f.name).toMatch(/Accountant-Questions_.*\.pdf/); expect(f.buf.subarray(0, 5).toString()).toBe("%PDF-");
    const raw = f.buf.toString("latin1");
    expect(raw.match(/\/Type \/Page\b(?!s)/g)).toHaveLength(1);
    expect(raw).toMatch(/\/FontName \/\w+\+NotoSansDevanagari/);
    // the drawing: a rectangle for each tick box (7 questions, all yes or no)
    const drawn = [...raw.matchAll(/stream\r?\n([\s\S]*?)\r?\nendstream/g)].map(m => { try { return inflateSync(Buffer.from(m[1], "latin1")).toString("latin1"); } catch { return ""; } }).join("\n");
    expect(drawn.match(/ 9 9 re/g)?.length).toBe(14);
  });
  it("everything (Excel): every question with its answer, retired ones marked; refusals", async () => {
    const { id } = await byCode("VAT-Q3");
    await api("admin", "POST", `/accountant-questions/${id}/retire`);
    const f = await file("acct", "/accountant-questions/export/all"), t = await table(f.buf), rows = await board();
    expect(t.rows.map(r => r.Code)).toEqual(rows.map(r => r.code));
    expect(t.rows.find(r => r.Code === "PACK-1")).toMatchObject({ Area: "Pack", Status: "Answered", Answer: "No; only the last page", "Answer entered by": "keeper", Retired: "" });
    expect(t.rows.find(r => r.Code === "VAT-Q3")).toMatchObject({ Retired: "Yes", Source: "docs/design/vat-return-and-fees.md, section 7.1", "If no answer, the build does": "Not built" });
    expect((await api("admin", "GET", "/accountant-questions/export/all?format=pdf")).status).toBe(400);
    expect((await api("admin", "GET", "/accountant-questions/export/x")).status).toBe(404);
    for (const r of rows.filter(r => r.nextSheet)) await api("admin", "PATCH", `/accountant-questions/${r.id}`, { nextSheet: false });
    expect((await api("admin", "GET", "/accountant-questions/export/sheet?format=pdf")).body.error).toMatch(/No question is ticked/);
  });
});
