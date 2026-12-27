// Speed (2026-11-30): what the Speed card measures. /speed/ping is tiny and public (no database) to time the connection;
// /speed/server (admin) times the database, the server calling itself, and the server calling itself through the
// tunnel, and lists the slowest API routes since the last restart.
import { Router } from "express";
import type { Response } from "express";
import { sql } from "drizzle-orm";
import { db } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { slowestEndpoints, latencyPercentiles } from "../lib/slowLog";

const router = Router();

router.get("/speed/ping", (_req, res): void => {
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true });
});

async function timeGet(url: string): Promise<number | null> {
  const t = process.hrtime.bigint();
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000), cache: "no-store" } as RequestInit);
    await r.arrayBuffer();
    return r.ok ? Number(process.hrtime.bigint() - t) / 1e6 : null;
  } catch { return null; }
}
async function medianOf(url: string, n = 3) {
  const ok: number[] = [];
  for (let i = 0; i < n; i++) { const ms = await timeGet(url); if (ms != null) ok.push(ms); }
  if (!ok.length) return null;
  ok.sort((a, b) => a - b);
  return Math.round(ok[Math.floor(ok.length / 2)] * 10) / 10;
}
const ms1 = (t: bigint) => Math.round(Number(process.hrtime.bigint() - t) / 1e5) / 10;

router.get("/speed/server", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if ((req.user?.role as string | undefined) !== "admin") { res.status(403).json({ error: "Only the admin can run the speed test." }); return; }
  const dbTimes: number[] = [];
  for (let i = 0; i < 3; i++) { const t = process.hrtime.bigint(); await db.execute(sql`SELECT 1`); dbTimes.push(ms1(t)); }
  dbTimes.sort((a, b) => a - b);
  const t2 = process.hrtime.bigint();
  await db.execute(sql`SELECT COUNT(*) FROM orders`);
  const ordersCountMs = ms1(t2);
  const pub = (process.env.PUBLIC_API_URL ?? "https://api.sulimhadurbar.com").replace(/\/$/, "");
  res.json({
    dbMs: dbTimes[1], ordersCountMs,
    localMs: await medianOf(`http://127.0.0.1:${req.socket.localPort}/api/speed/ping`),
    tunnelMs: await medianOf(`${pub}/api/speed/ping`),
    slow: slowestEndpoints(),
    latency: latencyPercentiles(), // security-speed-audit: p95 / p99 of the last 24 hours (since the restart when sooner)
  });
});

export default router;
