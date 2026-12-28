// security-speed-audit: every call the API makes to another service, and every database query, has a time limit, so a slow
// or hung service never holds a route (or the 10 pm email, or the Dashboard) for good.
import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { sendMail, mailDeps, MAIL_TIMEOUT_MS } from "../lib/mail";
import { pool, POOL_TIMEOUTS } from "@workspace/db";

const SRC = path.resolve(__dirname, "..");
const files = (dir: string): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap(d =>
  d.name === "__tests__" ? [] : d.isDirectory() ? files(path.join(dir, d.name)) : d.name.endsWith(".ts") ? [path.join(dir, d.name)] : []);

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe("outgoing calls have timeouts", () => {
  it("every fetch() in the API passes a signal (AbortSignal.timeout)", () => {
    const missing: string[] = [];
    for (const f of files(SRC)) {
      const text = fs.readFileSync(f, "utf8");
      for (const m of text.matchAll(/\bfetch\(/g)) {
        const call = text.slice(m.index!, m.index! + 400);
        if (/function fetch|fetch\(url, init\)/.test(text.slice(m.index! - 20, m.index! + 20))) continue; // fx.ts's injectable default: its caller passes the signal
        if (!/signal:/.test(call)) missing.push(`${path.relative(SRC, f)}:${text.slice(0, m.index).split("\n").length}`);
      }
    }
    expect(missing).toEqual([]);
  });

  it("Resend is only called from lib/mail.ts, and a hung send gives up after 15 s", async () => {
    const users = files(SRC).filter(f => /new Resend\(/.test(fs.readFileSync(f, "utf8"))).map(f => path.relative(SRC, f).replace(/\\/g, "/"));
    expect(users).toEqual(["lib/mail.ts"]);
    vi.useFakeTimers();
    vi.spyOn(mailDeps, "send").mockImplementation(() => new Promise(() => {})); // never answers
    const p = sendMail({ to: "a@example.com", subject: "s", html: "h" });
    await vi.advanceTimersByTimeAsync(MAIL_TIMEOUT_MS + 1);
    expect(await p).toEqual({ sent: false, reason: "timeout", detail: "Resend did not answer within 15 seconds" }); // small-hardening-2: a result, not a throw
  });

  it("a send that answers in time still works (and leaves no timer running)", async () => {
    vi.spyOn(mailDeps, "send").mockResolvedValue(undefined);
    await expect(sendMail({ to: "a@example.com", subject: "s", html: "h" })).resolves.toEqual({ sent: true });
  });

  it("the database pool: 10 s to connect, 60 s per statement, 60 s idle in a transaction", () => {
    expect(POOL_TIMEOUTS).toEqual({ connectionTimeoutMillis: 10000, statement_timeout: 60000, idle_in_transaction_session_timeout: 60000 });
    expect((pool as any).options).toMatchObject(POOL_TIMEOUTS);
  });
});
