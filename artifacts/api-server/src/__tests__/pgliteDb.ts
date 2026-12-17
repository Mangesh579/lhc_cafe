// Test helper: a fresh in-memory PostgreSQL (PGlite) with the full Drizzle schema, for tests that need
// real transactions. Nothing here touches a real database, unless TEST_PG_URL is set (below).
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@workspace/db/schema";
import { createRequire } from "node:module";

const require_ = createRequire(import.meta.url);
let migrationSql: string[] | null = null;

async function schemaSql(): Promise<string[]> {
  if (migrationSql) return migrationSql;
  const kit = require_("drizzle-kit/api") as typeof import("drizzle-kit/api");
  const empty = kit.generateDrizzleJson({});
  const full = kit.generateDrizzleJson(schema as Record<string, unknown>);
  migrationSql = await kit.generateMigration(empty, full);
  return migrationSql;
}

export async function freshDb() {
  if (process.env.TEST_PG_URL) return freshPgDb();
  const client = new PGlite();
  for (const stmt of await schemaSql()) await client.exec(stmt);
  const db = drizzle(client, { schema });
  return { client, db: db as any };
}

// Build 4 / B4 Part C: the same tests on a real, local PostgreSQL (never the server's). With TEST_PG_URL (a superuser URL of a
// local test cluster) every freshDb() is a new database t_<...> there, built as that superuser (the schema, and every
// migration the test runs with client.exec, as on the server). With TEST_PG_APP=1 the API under test (the db the routes use)
// connects as sulimhadesk_app (db/roles/app_role.sql; create the role once with that file first) while the test's own
// fixture SQL (client.exec, client.query) runs as the superuser, as the owner's migrations do. Each exec re-applies the
// grants, as the owner does after a migration. close() drops the database. Run with TZ=UTC (production's timezone).
const dbRequire = createRequire(new URL("../../../../lib/db/package.json", import.meta.url));
let grantsSql: string | null = null;
async function freshPgDb() {
  const { readFileSync } = await import("node:fs");
  const pg = dbRequire("pg");  // lib/db's own dependency (the API's pg)
  const { drizzle: drizzlePg } = dbRequire("drizzle-orm/node-postgres") as typeof import("drizzle-orm/node-postgres");
  const adminUrl = process.env.TEST_PG_URL!;
  const name = `t_${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.query(`ALTER DATABASE ${name} SET timezone TO 'UTC'`);
  // B5 Part A: many tests fake Date (vi.useFakeTimers({ toFake: ["Date"] })). PGlite's now() follows that clock; a real
  // PostgreSQL's does not, so a column default or a "within 24 hours" check saw the real date. Here now() resolves to
  // testclock.now() (search_path puts testclock before pg_catalog, also for the column defaults made below): the test's
  // faked time when Date is faked, else the real now(). Production is untouched: the API and the database share one clock.
  await admin.query(`ALTER DATABASE ${name} SET search_path = public, testclock, pg_catalog`);
  await admin.end();
  const at = (user?: string, password?: string) => { const u = new URL(adminUrl); u.pathname = `/${name}`; if (user) { u.username = user; u.password = password ?? ""; } return u.toString(); };
  const owner = new pg.Pool({ connectionString: at(), max: 3 });
  const rawOwnerQuery = owner.query.bind(owner);
  await rawOwnerQuery(`CREATE SCHEMA testclock; CREATE TABLE testclock.state (at timestamptz); INSERT INTO testclock.state VALUES (NULL);
    CREATE FUNCTION testclock.now() RETURNS timestamptz LANGUAGE sql STABLE AS $$ SELECT COALESCE((SELECT at FROM testclock.state), pg_catalog.now()) $$;
    GRANT USAGE ON SCHEMA testclock TO PUBLIC; GRANT SELECT ON testclock.state TO PUBLIC;`);
  let synced: number | null = null;
  const sync = async () => {
    const real = performance.timeOrigin + performance.now(), t = Date.now(); // performance is not faked (toFake: ["Date"])
    const fake = Math.abs(t - real) > 5000 ? t : null;
    if (fake === synced) return;
    synced = fake;
    await rawOwnerQuery(`UPDATE testclock.state SET at = $1`, [fake === null ? null : new Date(fake).toISOString()]);
  };
  const withClock = (pool: any) => {
    const q = pool.query.bind(pool), c = pool.connect.bind(pool);
    pool.query = async (...a: any[]) => { await sync(); return q(...a); };
    pool.connect = (...a: any[]) => (typeof a[0] === "function" ? c(...a) : sync().then(() => c())); // pg's own query() passes a callback
    return pool;
  };
  withClock(owner);
  for (const stmt of await schemaSql()) await owner.query(stmt);
  const asApp = process.env.TEST_PG_APP === "1";
  if (asApp) {
    if (!grantsSql) {
      const file = readFileSync(new URL("../../../../db/roles/app_role.sql", import.meta.url), "utf8");
      grantsSql = file.slice(file.indexOf("CREATE OR REPLACE FUNCTION sulimhadesk_app_grants"), file.indexOf("-- ==== psql only ===="));
    }
    await owner.query(grantsSql);
  }
  const app = asApp ? withClock(new pg.Pool({ connectionString: at("sulimhadesk_app", process.env.TEST_PG_APP_PASSWORD ?? "test"), max: 5 })) : owner;
  const regrant = async () => { if (asApp) await owner.query("SELECT sulimhadesk_app_grants()"); };
  const client = {
    exec: async (sqlText: string) => { const r = await owner.query(sqlText); await regrant(); return r; },
    query: (sqlText: string, params?: unknown[]) => owner.query(sqlText, params as any[]),
    close: async () => {
      await app.end(); if (app !== owner) await owner.end();
      const a = new pg.Client({ connectionString: adminUrl }); await a.connect();
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`); await a.end();
    },
  };
  // pool: the routes' own connection pool (a test that counts the routes' queries spies on it; on PGlite it is the client)
  return { client: client as unknown as PGlite, db: drizzlePg(app, { schema }) as any, pool: app };
}
