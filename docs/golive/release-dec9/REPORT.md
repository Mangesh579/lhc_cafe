# release-dec9: the final candidate, checked like Rehearsal 1D

For the owner. 2026-12-07. Local copies only; nothing run on the server; nothing merged or pushed.

**Merge one branch on Dec 9:** `release-dec9`, or `release-dec9-layout` if you approve the invoice PNGs (it is
release-dec9 plus the new hotel PDF layout). Both contain main-1d, hotel-h2b and hotel-ids and merge into main with no
conflict. Migrations: 045, 046, 047, 048, 049 (SERVER-PLAN.md in rehearsal-1d/).

| Check | Result | Evidence |
|---|---|---|
| LHC-unchanged: main-1d alone vs release-dec9, the same steps of rehearsals 1, 1B, 1C and Sulimha's week, 81 LHC views at one clock | 81 of 81 identical, 0 differences. Only additions: `book` ("lhc") and an empty `channelId` | lhc-compare.txt |
| Step results | The same on both copies; the only differences are H2b's own features, refused on main | run-main.log, run-release.log |
| Sulimha's week | No FAIL, no WARN (R2 removed the 11 May cash warning) | sulimha-week.log |
| Whole-app scan, every role | No findings | scan/ |
| Full test suite | release-dec9 all pass; release-dec9-layout all pass (guests3f's known load flake passed 3 of 3 alone) | — |
| R2 | A document voided before its day is posted never reaches Sulimha's books | sulimhaBooks.test.ts |
| R3 | LHC's Audit trail without Sulimha's actions; Hotel > Accounts > Audit trail | sulimhaBooks.test.ts |
| R4 | Each statement amount in its own currency, both layouts | r4/*.png |
| Booking and ID rules | API tests; the dialog driven in a browser on all four paths; the ID on the statement | docs/golive/hotel-ids/ |

The drivers needed one change for the ID rule: they now send the main guest's ID with each check-in, on both copies.

## Review fix (owner's review, 2026-12-07)

| Check | Result | Evidence |
|---|---|---|
| Double-post guard after 046 | Was 500 (reproduced on PostgreSQL with 046); now 409 "was posted a moment ago" on both key names | review-fix/race.txt; postedTwice.test.ts |
| Other checks on a name 046 to 049 change | None (grep of every constraint/index name and ON CONFLICT target) | CHANGELOG (bm) |
| SERVER-PLAN.md 3.4 | Migration files copied from origin/release-dec9 (identical on release-dec9-layout) | rehearsal-1d/SERVER-PLAN.md |
| Full suite | release-dec9 1,020 pass; release-dec9-layout 1,027 pass; both web builds pass | — |
| LHC-unchanged, both candidates against main-1d | 81 of 81 identical, 0 differences, each | review-fix/lhc-compare-*.txt |
| Whole-app scan, every role, both candidates | No findings | review-fix/scan-*/ |

## Late check-in and Sulimha's chart (owner, 2026-12-08), on release-dec9-layout

| Check | Result | Evidence |
|---|---|---|
| Late check-in, cut-off, no-show, reinstate | 5 tests (01:30 check-in for yesterday's booking; cut-off for Today and no-show; reinstated then checked in late; refusals when a night is taken and after 24 h; the setting), red with the old check-in rule | hotelLate.test.ts |
| The screen | Yesterday's booking under "Arriving tonight" before noon, "Check in (late arrival)", the ID dialog, checked in with both nights from the booked arrival; no page errors | late-and-chart/*.png |
| Sulimha's chart | The admin approves (who and when); where used on every account; rule accounts not moved or deactivated; a rename's audit names its postings | chartUses.test.ts, sulimhaBooks.test.ts |
| Migrations 045 to 050 on a fresh production copy | All in order, then all again: no error | — |
| Full suite | All pass (guests3f's known load flake passed alone) | — |
| LHC-unchanged against main-1d | 81 of 81 identical, 0 differences | late-and-chart/lhc-compare.txt |
| Whole-app scan, every role | No findings | late-and-chart/scan/ |
