# The API tests on a real PostgreSQL (Build 5, Part A)

The API suite normally runs on PGlite, an in-memory PostgreSQL in WebAssembly. Production runs PostgreSQL 18 on the server. PGlite differs in three ways the tests relied on without saying so, so in Build 4 a run on a real PostgreSQL 18 failed in places. Build 5 looked at each failure, fixed the tests where PGlite was the cause, and makes the real-PostgreSQL run a normal step (`pnpm test:pg`).

Nothing here runs on the server or on production data. The run uses a local test cluster only.

## How to run it

1. Start a local PostgreSQL 18 (any port; the examples use 15545). Never point it at the server.
2. Once per cluster, for the app-role run only: create the role with `db/roles/app_role.sql` (password `test`, or set `TEST_PG_APP_PASSWORD`):
   ```
   psql -h localhost -p 15545 -U postgres -X -v ON_ERROR_STOP=1 -v app_password=test < db/roles/app_role.sql
   ```
3. Run the listed files (from the repository folder, PowerShell or bash):
   ```
   TEST_PG_URL=postgres://postgres@localhost:15545/postgres pnpm test:pg              # as postgres
   TEST_PG_URL=postgres://postgres@localhost:15545/postgres TEST_PG_APP=1 pnpm test:pg  # the routes connect as sulimhadesk_app
   TEST_PG_URL=postgres://postgres@localhost:15545/postgres pnpm test:pg --all        # the whole suite
   ```
   `pnpm test:pg` sets `TZ=UTC` (the server's time zone). Each test file creates its own database `t_<...>` on the cluster and drops it at the end. The script refuses a URL that names `cafenexus` or the server's address.

The list is `PG_FILES` in `artifacts/api-server/scripts/test-pg.mjs`: the tests that check something only a real PostgreSQL shows (the app role, real concurrency, the triggers), and every file below that once failed there. Run it after a change to API routes, access rules or a migration, next to `pnpm test`.

## What the test helper does on a real PostgreSQL

`src/__tests__/pgliteDb.ts`, with `TEST_PG_URL` set:

- **The clock.** 77 test files fake the JavaScript clock (`vi.useFakeTimers({ toFake: ["Date"] })`). PGlite's `now()` follows that faked clock, but a real PostgreSQL's does not. So a column default (`created_at DEFAULT now()`) or a check such as "within 24 hours" saw the real date there. The helper now gives each test database a `testclock.now()` that `search_path` puts ahead of `pg_catalog.now()`. It returns the test's faked time while `Date` is faked, else the real `now()`. This is what production has anyway: the API and the database run on one machine with one clock. Only the test databases get it; no migration and no production code changes.
- **The hooks.** Creating and dropping a database per file takes longer than vitest's default 10 s hook limit when the suite runs in parallel. `vitest.config.ts` gives hooks 180 s when `TEST_PG_URL` is set; PGlite keeps 10 s.
- **The routes' pool.** On PGlite the routes and the test share one client; on a real PostgreSQL the routes use their own connection pool, which `freshDb()` now returns as `pool`.

## The failures, one by one

Run of 17 Dec 2026, before the fixes. PostgreSQL 18.4 on the local cluster, as `postgres`, `TZ=UTC`, the whole suite: **23 tests failed in 25 files** (1193 passed, 6 skipped; 13 of the 25 files failed only in a hook).

Classes:

- **(a)** The test assumes PGlite behaviour (one query at a time, a missing extension, collation or ordering, time zone, a numeric type's text form, a lock that never waits, the clock).
- **(b)** A real behaviour of the code that production would show.

| File | Test | Error line | Class | Cause | What changed |
|---|---|---|---|---|---|
| accountConversionRun | preview > groups per visit...; conversion > rolls everything back...; conversion > refuses a bill the dry run blocks | Hook timed out in 10000ms (`beforeAll`, line 28) | a | the per-file database is created in the hook; 10 s is too short in a parallel run | hook limit 180 s on PostgreSQL |
| accountsMonth | (the file) | Hook timed out in 10000ms (line 117) | a | the same, in `afterAll` (dropping the database) | the same |
| d1Refunds | (the file) | Hook timed out in 10000ms (line 66) | a | the same | the same |
| eventsRewards | (the file) | Hook timed out in 10000ms (line 68) | a | the same | the same |
| g1CardRefunds | (the file) | Hook timed out in 10000ms (line 68) | a | the same | the same |
| hotelIcal | (the file) | Hook timed out in 10000ms (line 86) | a | the same | the same |
| hotelSettle | (the file) | Hook timed out in 10000ms (line 114) | a | the same | the same |
| monthClose | (the file) | Hook timed out in 10000ms (line 64) | a | the same | the same |
| owner8 | (the file) | Hook timed out in 10000ms (line 80) | a | the same | the same |
| purchaseBills | (the file) | Hook timed out in 10000ms (line 59) | a | the same | the same |
| reports4b | (the file) | Hook timed out in 10000ms (line 124) | a | the same | the same |
| reportsPerf | (the file) | Hook timed out in 10000ms (line 58) | a | the same | the same |
| routeSweep | (the file) | Hook timed out in 10000ms (line 65) | a | the same | the same |
| stockIntegrity | (the file) | Hook timed out in 10000ms (line 35) | a | the same | the same |
| vatReturn5f | (the file) | Hook timed out in 10000ms (line 89) | a | the same | the same |
| appScan | POST /staff/punch > ... a second in (a double tap, at once) is refused ... | expected [ 201, 201 ] to deeply equal [ 201, 409 ] | a | the clock: the first "in" got the real date (17 Dec) from the database, the app's "today" was the faked 6 Dec, so "already punched in today" did not match. **Not a race:** see Part B below | the test clock |
| guests3f | 30 guests: the same answers ..., and the same number of queries as for 3 | expected 0 to be greater than 0 | a | the test counts queries on the PGlite client; on PostgreSQL the routes use their own pool | the test counts on `ctx.pool` when there is one |
| hotelCounter | data export > ... exactly its listed columns | expected created_at to match /2027-01-1\d.../ | a | the clock (`created_at` default) | the test clock |
| hotelLate | a reinstatement is refused ... after 24 hours | .toMatch() expects a string, got undefined | a | the clock (the no-show's time came from `now()`) | the test clock |
| irdPack1202 | the audit log > records logins and failed logins | expected [...] to deeply equal ArrayContaining | a | the clock (`audit_log.at` default, then a date range) | the test clock |
| irdPack1202 | the audit log > lists reprints with their copy number and the VAT switch | expected [...] to deeply equal ArrayContaining | a | the clock | the test clock |
| ownerRequests1213 | the same items on the same table within 10 minutes are flagged both ways ... | expected [ 3, 2, 3, null ] to deeply equal [ 3, 2, null, null ] | a | the clock (the KOT's `created_at`) | the test clock |
| ownerRequests1213 | a supervisor cancels today's paid bill ... | expected 4 to be null | a | the clock | the test clock |
| ownerRequests1213 | Stock by date: one menu item ... | expected [] to deeply equal [ 'D-Milk' ] | a | the clock (stock log times) | the test clock |
| qrMyOrdersScope | returns this session's orders ... from the last 12 hours | expected [ 3 ] to deeply equal [ 3, 6, 7 ] | a | the clock | the test clock |
| school6a | fees paid > the head barista records Rs 16,000 ... | expected [ [ 'receipt', ... ] ] to deeply equal [ [ 'fee_invoice', ... ] ] | a | the clock: lines ordered by `created_at` came out in the wrong order | the test clock |
| stockAdjustments | 7 tests in "16 Dec: the adjustments in the day review", and "posting > posts the day ..." | Cannot read properties of undefined (reading 'lines'); expected [] to have a length of 5 | a | the clock: the stock log rows were dated today, not the faked 16 Dec | the test clock |
| stockCounts | weekly: due with no count in the last 7 days | expected [ 'Eggs' ] to deeply equal [ 'Croissant', 'Eggs' ] | a | the clock | the test clock |

**Class (b): none found.** No failure came from the code itself, café or hotel.

After the fixes, on the same cluster:

- the same 25 files as `postgres`: 25 passed (324 tests passed, 1 skipped);
- `pnpm test:pg` (31 files) as `postgres`: 358 passed, 5 skipped (dbProtectionPg needs the app role), and as `sulimhadesk_app` (`TEST_PG_APP=1`): 362 passed, 1 skipped;
- the whole suite as `sulimhadesk_app` (`pnpm test:pg --all`): **1241 passed, 2 skipped, 0 failed** (130 files).

Build 4's app-role list also had `hotelExtras` (2 tests) and routeSweep's "answers 4xx, never 5xx". hotelExtras needed the `LOCK TABLE hotel_invoices` right, which Build 4 granted. routeSweep's 5xx case was not traced again in this build. Both pass now as the app role, and both are on the list, so a return shows up.

## Part B: the café punch "race"

Build 4 listed "two simultaneous punches both get 201" as a café finding. It is not a race:

- `POST /staff/punch` already takes `SELECT ... FOR UPDATE` on the user's row before it reads the last punch (app scan, 2026-12-06), so two punches by one person run one after the other on PostgreSQL too.
- The appScan failure was the clock (above).
- A new test, `punchRace.test.ts`, uses the real clock. Each round fires 8 identical punches at once over separate connections, for 5 rounds of in and out. Exactly one succeeds each round; the other 7 get the usual 409 message.
  - On PostgreSQL 18 it **passes with the code as it is**.
  - With the row lock removed for one run (then restored; `staff.ts` is unchanged), it **fails**: 3 "out" punches succeeded in one round. So the test catches the race, and the existing lock is what prevents it.
- No advisory lock and no migration were added: the code already does what Part B asked. The refusal messages, single punches and the payroll inputs are unchanged.
