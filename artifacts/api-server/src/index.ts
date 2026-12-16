import app from "./app";
import { logger } from "./lib/logger";
import { startFxJob } from "./lib/fx";
import { startIcalJob } from "./lib/icalSync";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";
import { demoGuard, isDemo } from "./lib/demo";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// DEMO_MODE (owner, 2026-12-15): the demo runs only on sulimhadesk_demo, and that database only in demo mode
const [{ name: dbName }] = ((await db.execute(sql`SELECT current_database() AS name`)) as any).rows;
const refused = demoGuard(isDemo(), String(dbName));
if (refused) { logger.fatal({ database: dbName, demoMode: isDemo() }, refused); process.exit(1); }
if (isDemo()) logger.warn({ database: dbName }, "DEMO_MODE: sample data only; email goes to DEMO_EMAIL_TO, iCal sync is off");

app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
  startFxJob(); // step 10 H1: the NRB USD rate, refilled at start-up and retried hourly until today's is stored
  startIcalJob(); // step 10 H4: the platforms' calendars, every 15 minutes per feed (ICAL_JOB=off stops it)
});
