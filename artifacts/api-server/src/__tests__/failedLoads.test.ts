// fix-failed-loads (owner, 2026-12-23; the Build 20 sweep in docs/CHANGELOG.md 2026-12-22 (f)):
// (b) a real server failure answers a plain JSON sentence and logs the cause through the logger, never the database's text;
// (c) no console.error is left in the API (the logger is the one place server failures go);
// (a) the web screens whose list or report load used to fail silently show LoadError ("Could not load this list. Try again.")
//     with Try again, instead of an empty list that looks like no data.
import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import type { AddressInfo } from "node:net";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// every database call fails the way a broken database would, with text a guest must never see
const SECRET = 'relation "cafe_tables_secret" does not exist';
vi.mock("@workspace/db", async (importOriginal) => {
  const actual: any = await importOriginal();
  const fail = () => { throw new Error(SECRET); };
  return { ...actual, db: new Proxy({}, { get: () => fail }) };
});

const API = fileURLToPath(new URL("../", import.meta.url));
const WEB = join(API, "../../lhc-cafe/src");
const filesIn = (dir: string): string[] => readdirSync(dir).flatMap(f => { const p = join(dir, f); return statSync(p).isDirectory() ? filesIn(p) : [p]; });

describe("(b) a real server failure", () => {
  let server: any, base = "", spy: any;
  beforeAll(async () => {
    const { logger } = await import("../lib/logger");
    spy = vi.spyOn(logger, "error").mockImplementation(() => undefined as any);
    const { default: app } = await import("../app");
    await new Promise<void>(resolve => { server = app.listen(0, "127.0.0.1", () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
  }, 60_000); // the first import of the whole app can be slow on a cold cache
  afterAll(() => new Promise<void>(resolve => server.close(() => resolve())));

  it("answers 500 with a plain sentence, logs the cause, and never sends the database's text", async () => {
    const r = await fetch(`${base}/public/session/start`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ tableToken: "t1" }) });
    const text = await r.text();
    expect(r.status).toBe(500);
    expect(JSON.parse(text)).toEqual({ error: "This table could not be opened just now. Please scan the QR code again in a moment." });
    expect(text).not.toContain("relation");
    const call = spy.mock.calls.find((c: any[]) => c[1] === "QR table session failed");
    expect(call?.[0]?.err?.message).toBe(SECRET);
  });

  it("every 500 a route answers from its catch goes through serverError or logs through the logger first", () => {
    for (const f of filesIn(join(API, "routes")).filter(f => f.endsWith(".ts"))) {
      const lines = readFileSync(f, "utf8").split(/\r?\n/);
      lines.forEach((l, i) => {
        if (!l.includes("status(500)")) return;
        const before = lines.slice(Math.max(0, i - 3), i + 1).join("\n");
        expect(before, `${f}:${i + 1}`).toMatch(/logger\.error\(/);
      });
    }
  });
});

describe("(c) console.error", () => {
  it("is not used anywhere in the API's code (the logger is)", () => {
    const left = filesIn(API).filter(f => f.endsWith(".ts") && !f.includes("__tests__"))
      .flatMap(f => readFileSync(f, "utf8").split(/\r?\n/).map((l, i) => ({ f, i, l })))
      .filter(x => /console\.error\(/.test(x.l) && !/^\s*\/\//.test(x.l));
    expect(left.map(x => `${x.f}:${x.i + 1}`)).toEqual([]);
  });
});

describe("(a) web screens show a failed load", () => {
  // file -> the call whose failure used to leave an empty list (fix-failed-loads, 19 places)
  const SITES: [string, string][] = [
    ["pages/payroll.tsx", '"/gl/months"'], ["pages/payroll.tsx", '"/payroll/employees").then(setList)'], ["pages/payroll.tsx", '"/payroll/advances"'],
    ["pages/payroll.tsx", "/payroll/reports/salary-tds"], ["pages/payroll.tsx", '"/payroll/rules"'],
    ["pages/school.tsx", '"/school/courses").then(setList)'], ["pages/school.tsx", '"/school/batches").then(setList)'],
    ["pages/school.tsx", "/school/enrolments${batchId"], ["pages/school.tsx", 'x.status === "planned"'],
    ["components/school/SchoolReports.tsx", '"/school/batches"'], ["pages/events.tsx", 'apiJson("/events/claims").then(setRows)'],
    ["components/StockLedger.tsx", '"/inventory/counts"'], ["pages/staff.tsx", "/staff/shifts?userId="],
    ["pages/staff.tsx", '"/staff/members"'], ["pages/staff.tsx", "/staff/punches"],
    ["pages/dashboard.tsx", "/api/system/health"], ["pages/pos.tsx", "/api/tables"],
    ["pages/order-log.tsx", "/api/loyalty/customers"], ["pages/reports.tsx", '"/reports/parties"'],
  ];
  it("the message and its Try again button", () => {
    const src = readFileSync(join(WEB, "components/ui/load-error.tsx"), "utf8");
    expect(src).toContain('"Could not load this list. Try again."');
    expect(src).toMatch(/<Button[^>]*onClick=\{onRetry\}[^>]*>Try again<\/Button>/);
  });
  it.each(SITES)("%s: %s no longer swallows its failure", (file, call) => {
    const src = readFileSync(join(WEB, file), "utf8");
    expect(src).toContain('from "@/components/ui/load-error"');
    expect(src).toContain("<LoadError");
    // the first catch after the call (within 12 lines) keeps the failure, never throws it away
    const at = src.indexOf(call);
    expect(at, call).toBeGreaterThan(-1);
    const after = src.slice(at).split(/\r?\n/).slice(0, 12).join("\n");
    const c = after.indexOf("catch");
    expect(c, `${file} ${call}: no catch`).toBeGreaterThan(-1);
    const handler = after.slice(c, c + 60);
    expect(handler, `${file} ${call}`).not.toMatch(/^catch(\(\(\) => \{\s*\}\)| \{\s*\})/);
    expect(handler, `${file} ${call}`).toMatch(/[Ff]ailed\(true\)|fail\(|setHealth\(null\)/);
  });
});
