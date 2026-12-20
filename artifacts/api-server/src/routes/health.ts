import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { isDemo } from "../lib/demo";
import { activityStats } from "../lib/activity";

const router: IRouter = Router();

// audit 2026-11-29: the health check also reaches the database, so deploy.sh notices a server that cannot serve
router.get("/healthz", async (_req, res) => {
  try {
    await Promise.race([db.execute(sql`SELECT 1`), new Promise((_, no) => setTimeout(() => no(new Error("database timeout")), 3000))]);
    res.json({ ...HealthCheckResponse.parse({ status: "ok" }), demo: isDemo(), activityLogFailed: activityStats.failed }); // activityLogFailed (Build 12): a count, never a failure. DEMO_MODE: the web shows its banner (also before sign-in)
  } catch {
    res.status(503).json({ status: "database unavailable", demo: isDemo() });
  }
});

export default router;
