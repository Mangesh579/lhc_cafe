// Build 4 / B4 Parts B and C on a REAL local PostgreSQL (never the server): what the API's role sulimhadesk_app, a table's
// owner and a superuser can and cannot do to the protection. Runs only with TEST_PG_URL (a local superuser URL) and
// TEST_PG_APP=1 (the role made with db/roles/app_role.sql); skipped on PGlite, which has no real roles.
//   TZ=UTC TEST_PG_URL=postgres://postgres@localhost:15545/postgres TEST_PG_APP=1 npx vitest run src/__tests__/dbProtectionPg.test.ts
// It prints the table that docs/ird/procedure-compliance.md row 6 ख shows.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { freshDb } from "./pgliteDb";
import { B4_MIGRATIONS, mig, PROTECTED } from "./b4Fixtures";

const real = !!process.env.TEST_PG_URL && process.env.TEST_PG_APP === "1";
const pg = createRequire(new URL("../../../../lib/db/package.json", import.meta.url))("pg");
let ctx: Awaited<ReturnType<typeof freshDb>>;
let app: any, dbName = "";
const results: [string, string, string][] = [];
// runs inside a transaction that is always rolled back, so a statement that succeeds changes nothing
async function attempt(c: any, who: string, what: string, sqlText: string): Promise<"refused" | "allowed"> {
  await c.query("BEGIN");
  let out: "refused" | "allowed" = "allowed", why = "";
  try { await c.query(sqlText); } catch (e: any) { out = "refused"; why = String(e.message).split("\n")[0].slice(0, 90); }
  await c.query("ROLLBACK");
  results.push([who, what, out === "refused" ? `refused: ${why}` : "ALLOWED"]);
  return out;
}

describe.skipIf(!real)("database protection on a real PostgreSQL", () => {
  beforeAll(async () => {
    ctx = await freshDb();
    for (const f of [...B4_MIGRATIONS, "054_ird_master_bill.sql", "055_ird_master_bill_payment.sql"]) await ctx.client.exec(mig(f));
    dbName = ((await ctx.client.query("SELECT current_database() AS d")) as any).rows[0].d;
    await ctx.client.query(`INSERT INTO hotel_reservations (table_id, customer_id, channel_id, arrival, departure, created_by) VALUES (1, 1, 1, '2027-01-15', '2027-01-16', 't')`);
    await ctx.client.query(`INSERT INTO hotel_invoices (invoice_no, kind, reservation_id, invoice_date, buyer_name, seller_name, seller_address, seller_pan, net, vat, total, created_by)
      VALUES ('SD-TEST-1', 'invoice', 1, '2027-01-16', 'Guest', 'Sulimha', 'Patan', '108826304', 100, 0, 100, 't')`);
    const u = new URL(process.env.TEST_PG_URL!); u.pathname = `/${dbName}`; u.username = "sulimhadesk_app"; u.password = process.env.TEST_PG_APP_PASSWORD ?? "test";
    app = new pg.Client({ connectionString: u.toString() }); await app.connect();
  }, 240000);
  afterAll(async () => {
    console.log("\n| Who | Attempt | Result |\n|---|---|---|\n" + results.map(r => `| ${r.join(" | ")} |`).join("\n"));
    await app?.end(); await ctx?.client.close();
  }, 120000);

  it("the role itself: no superuser, no createdb, no createrole, owns nothing here", async () => {
    const [r] = ((await ctx.client.query(`SELECT rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls,
      (SELECT count(*)::int FROM pg_class c WHERE c.relowner = (SELECT oid FROM pg_roles WHERE rolname = 'sulimhadesk_app')) AS owns FROM pg_roles WHERE rolname = 'sulimhadesk_app'`)) as any).rows;
    expect(r).toEqual({ rolsuper: false, rolcreatedb: false, rolcreaterole: false, rolreplication: false, rolbypassrls: false, owns: 0 });
  });
  it("as sulimhadesk_app every way round the protection is refused", async () => {
    const A = "sulimhadesk_app";
    for (const t of PROTECTED) expect(await attempt(app, A, `TRUNCATE ${t}`, `TRUNCATE ${t} CASCADE`), t).toBe("refused");
    expect(await attempt(app, A, "ALTER TABLE hotel_invoices DISABLE TRIGGER", "ALTER TABLE hotel_invoices DISABLE TRIGGER hotel_invoices_no_change")).toBe("refused");
    expect(await attempt(app, A, "ALTER TABLE ... DISABLE TRIGGER ALL", "ALTER TABLE row_history DISABLE TRIGGER ALL")).toBe("refused");
    expect(await attempt(app, A, "DROP TRIGGER", "DROP TRIGGER hotel_invoices_no_change ON hotel_invoices")).toBe("refused");
    expect(await attempt(app, A, "DROP FUNCTION (the guard)", "DROP FUNCTION hotel_doc_insert_only() CASCADE")).toBe("refused");
    expect(await attempt(app, A, "SET session_replication_role = replica", "SET session_replication_role = replica")).toBe("refused");
    expect(await attempt(app, A, "UPDATE hotel_invoices (insert-only)", "UPDATE hotel_invoices SET total = 1")).toBe("refused");
    expect(await attempt(app, A, "DELETE FROM hotel_invoices (insert-only)", "DELETE FROM hotel_invoices")).toBe("refused");
    expect(await attempt(app, A, "UPDATE audit_log", "UPDATE audit_log SET detail = 'x'")).toBe("refused");
    expect(await attempt(app, A, "INSERT INTO row_history (forge a history row)", "INSERT INTO row_history (table_name, row_key, operation, old_row) VALUES ('x', '1', 'DELETE', '{}')")).toBe("refused");
    expect(await attempt(app, A, "DELETE FROM hotel_payments (void-only)", "DELETE FROM hotel_payments")).toBe("refused");
    // Build 17 (070): Sulimha's VAT books by the role's grants alone (the triggers come on top)
    for (const t of ["sulimha_purchase_lines", "sulimha_vat_filings", "sulimha_vat_checklist"]) {
      expect(await attempt(app, A, `UPDATE ${t} (insert-only)`, `UPDATE ${t} SET id = id`), t).toBe("refused");
      expect(await attempt(app, A, `DELETE FROM ${t} (insert-only)`, `DELETE FROM ${t}`), t).toBe("refused");
    }
    // Build 21 (075): the late fee, interest, penalty and the payment's notes are insert-only too (no correction in place)
    expect(await attempt(app, A, "UPDATE sulimha_vat_filings late fee (insert-only)", "UPDATE sulimha_vat_filings SET late_fee = 0, note = 'x'")).toBe("refused");
    expect(await attempt(app, A, "DELETE FROM sulimha_purchase_bills (void-only)", "DELETE FROM sulimha_purchase_bills")).toBe("refused");
    expect(await attempt(app, A, "DELETE FROM sulimha_paper_invoices (void-only)", "DELETE FROM sulimha_paper_invoices")).toBe("refused");
    expect(await attempt(app, A, "DROP TABLE", "DROP TABLE hotel_rates")).toBe("refused");
    expect(await attempt(app, A, "ALTER TABLE ... OWNER TO sulimhadesk_app", "ALTER TABLE hotel_invoices OWNER TO sulimhadesk_app")).toBe("refused");
    expect(await attempt(app, A, "CREATE TABLE (in schema public)", "CREATE TABLE b4_probe (x int)")).toBe("refused");
  });
  it("as sulimhadesk_app the normal work still goes: insert an invoice, lock it, read it; change a rate; history is written by the trigger", async () => {
    await app.query("BEGIN");
    await app.query(`SELECT set_config('app.user', 'app-test', true)`);
    await app.query(`INSERT INTO hotel_invoices (invoice_no, kind, reservation_id, invoice_date, buyer_name, seller_name, seller_address, seller_pan, net, vat, total, created_by)
      VALUES ('SD-TEST-2', 'invoice', 1, '2027-01-16', 'Guest', 'Sulimha', 'Patan', '108826304', 100, 0, 100, 'app-test')`);
    await app.query(`SELECT id FROM hotel_invoices WHERE invoice_no = 'SD-TEST-2' FOR UPDATE`);
    await app.query(`INSERT INTO hotel_room_types (name) VALUES ('Probe')`);
    await app.query(`INSERT INTO hotel_rates (room_type_id, rate) SELECT id, 100 FROM hotel_room_types WHERE name = 'Probe'`);
    await app.query(`UPDATE hotel_rates SET rate = 120 WHERE rate = 100`);
    await app.query(`SELECT pg_advisory_xact_lock(hashtext('probe'))`);
    await app.query("COMMIT");
    const h = (await app.query(`SELECT changed_by, old_row->>'rate' AS was FROM row_history WHERE table_name = 'hotel_rates'`)).rows;
    expect(h).toEqual([{ changed_by: "app-test", was: "100.00" }]);
  });
  it("for the record: what a table owner and a superuser can still do (why Part C matters)", async () => {
    const su = new pg.Client({ connectionString: (() => { const u = new URL(process.env.TEST_PG_URL!); u.pathname = `/${dbName}`; return u.toString(); })() });
    await su.connect();
    const S = "superuser (postgres)";
    expect(await attempt(su, S, "TRUNCATE hotel_invoices", "TRUNCATE hotel_invoices CASCADE")).toBe("refused");
    expect(await attempt(su, S, "UPDATE hotel_invoices", "UPDATE hotel_invoices SET total = 1")).toBe("refused");
    expect(await attempt(su, S, "ALTER TABLE ... DISABLE TRIGGER, then UPDATE", "ALTER TABLE hotel_invoices DISABLE TRIGGER hotel_invoices_no_change; UPDATE hotel_invoices SET total = 1")).toBe("allowed");
    expect(await attempt(su, S, "DROP TRIGGER, then UPDATE", "DROP TRIGGER hotel_invoices_no_change ON hotel_invoices; UPDATE hotel_invoices SET total = 1")).toBe("allowed");
    expect(await attempt(su, S, "SET session_replication_role = replica, then UPDATE and TRUNCATE", "SET LOCAL session_replication_role = replica; UPDATE hotel_invoices SET total = 1; TRUNCATE hotel_invoices CASCADE")).toBe("allowed");
    const O = "table owner (not superuser)";
    await su.query(`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'b4_owner_probe') THEN CREATE ROLE b4_owner_probe NOLOGIN; END IF; END $$`);
    expect(await attempt(su, O, "ALTER TABLE ... DISABLE TRIGGER, then UPDATE", "ALTER TABLE hotel_invoices OWNER TO b4_owner_probe; SET LOCAL ROLE b4_owner_probe; ALTER TABLE hotel_invoices DISABLE TRIGGER hotel_invoices_no_change; UPDATE hotel_invoices SET total = 1")).toBe("allowed");
    expect(await attempt(su, O, "DROP TRIGGER", "ALTER TABLE hotel_invoices OWNER TO b4_owner_probe; SET LOCAL ROLE b4_owner_probe; DROP TRIGGER hotel_invoices_no_change ON hotel_invoices")).toBe("allowed");
    expect(await attempt(su, O, "SET session_replication_role = replica", "ALTER TABLE hotel_invoices OWNER TO b4_owner_probe; SET LOCAL ROLE b4_owner_probe; SET LOCAL session_replication_role = replica")).toBe("refused");
    await su.query("DROP ROLE IF EXISTS b4_owner_probe");
    await su.end();
  });
});
