import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

// security-speed-audit: no query or wait runs for ever. 10 s to get a connection, 60 s for one statement (the largest report
// takes well under a second at today's sizes) and 60 s idle inside an open transaction, which would otherwise hold its row locks.
export const POOL_TIMEOUTS = { connectionTimeoutMillis: 10_000, statement_timeout: 60_000, idle_in_transaction_session_timeout: 60_000 };
export const pool = new Pool({ connectionString: process.env.DATABASE_URL, ...POOL_TIMEOUTS });
// fix-pack 2026-12-02: an idle connection that the database closes (a restart, a terminated backend) emits "error" on the
// pool; with no listener Node ends the whole API. Log it instead: the pool drops that client and opens a new one when needed.
pool.on("error", (err) => { console.error("database pool: idle client error:", err.message); });
export const db = drizzle(pool, { schema });

export * from "./schema";
