import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema";

const { Pool } = pg;

if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL must be set. Did you forget to provision a database?",
  );
}

export const pool = new Pool({ connectionString: process.env.DATABASE_URL });
// fix-pack 2026-12-02: an idle connection that the database closes (a restart, a terminated backend) emits "error" on the
// pool; with no listener Node ends the whole API. Log it instead: the pool drops that client and opens a new one when needed.
pool.on("error", (err) => { console.error("database pool: idle client error:", err.message); });
export const db = drizzle(pool, { schema });

export * from "./schema";
