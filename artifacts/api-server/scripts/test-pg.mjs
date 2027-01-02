// Build 5 / B5 Part A: the API tests on a real, local PostgreSQL (never the server's). docs/ird/real-postgres-tests.md.
//   TEST_PG_URL=postgres://postgres@localhost:15545/postgres pnpm test:pg            the listed files below
//   TEST_PG_URL=... pnpm test:pg --all                                              the whole suite
//   TEST_PG_URL=... TEST_PG_APP=1 pnpm test:pg                                       the routes connect as sulimhadesk_app
// TEST_PG_URL is a superuser URL of a local test cluster: each test file creates its own database t_<...> there and drops it.
// TEST_PG_APP=1 needs the role made once with db/roles/app_role.sql (its password in TEST_PG_APP_PASSWORD, default "test").
import { spawnSync } from "node:child_process";

// the files that check something only a real PostgreSQL shows (roles, real concurrency, triggers on a real cluster), and the
// files that once failed there only because of a PGlite assumption (kept on the list so they stay fixed)
export const PG_FILES = [
  // real PostgreSQL only, or real concurrency
  "dbProtectionPg", "punchRace", "rowHistory", "ledgerHistory", "irdRole", "accessMatrix",
  // B5 Part A: failed in Build 4 / Build 5 on PostgreSQL 18 before the fixes (the fake clock, the hook timeout, the query count)
  "appScan", "accountConversionRun", "accountsMonth", "d1Refunds", "eventsRewards", "g1CardRefunds", "guests3f", "hotelCounter", "hotelExtras", "hotelIcal",
  "hotelLate", "hotelSettle", "irdPack1202", "monthClose", "owner8", "ownerRequests1213", "purchaseBills", "qrMyOrdersScope", "reports4b",
  "reportsPerf", "routeSweep", "school6a", "stockAdjustments", "stockCounts", "stockIntegrity", "vatReturn5f",
  // ird-guards: test invoices never post to Sulimha's ledger; LHC's VAT switch needs a recorded registration
  "sulimhaTestInvoices", "outputVat5e",
  // Build 10: the stock split (migration 061 on a real database, the roles x routes x department table)
  "stockAreas",
  // Build 11: actions per page (migration 062 on a real database, the converted pages)
  "accessActions", "accessStage3",
  // Build 13b: the supplier guard in the database (migration 065), two vouchers saved at once (the duplicate guard, the CV series)
  "cashVoucher",
  // release-3: reprint approvals and payment method changes together (two prints on one approval, two changes at once)
  "reprintMethodInterplay",
  // fix-refund-twice: the same money request twice at once counts once (migration 083)
  "requestOnce",
  // Build 14: custom roles (migration 066: the unique name index, the triggers)
  "customRoles",
  // Build 14 addendum 1: the owner's IRD trigger checks from the docs, run on a real database
  "irdOwnerChecks",
  // Build 15: the last role-name rules as actions, migration 067, and a role delete racing a new login (the row lock)
  "build15Access",
  // Build 16: made in-house items (migration 068 on a database in the 067 state, the recipe save's transaction)
  "madeInHouse",
  "paidFromPaper",
  "sulimhaVat",
  // Build 18: buying packs (migration 071's checks; with TEST_PG_APP=1 the pack columns are written as sulimhadesk_app)
  "buyingPacks",
  "build19StockApproval", "accountingChoices",
  "build20IngredientWaste",
  // fix-qr-redeem-transaction: 8 QR reward redemptions at once on separate connections (the member's row lock)
  "qrRedeemTx",
  // item-discounts: the payment transaction, the insert-only discount rows (with TEST_PG_APP=1 written as sulimhadesk_app), migration 079
  "itemDiscounts",
  "oldTillPay",
  // fix-made-cost: the calculated cost of made ingredients, the Stock Log cost, the purchase refusal, the waste posting
  "madeCost", "loyaltyLock", "billCorrections", "helpTickets", "accountantQuestions",
  // user-disable: migration 078 on a real database, sign-in refused and sessions stopped
  "userDisable", "mixedDeptBills",
  // fix-cancel-twice: two cancels, two KOT cancels and two credit note voids (café, school) at once on separate connections
  "cancelTwice", "school6c",
  // 080: VAT filings void-only (as sulimhadesk_app too), a paper void waiting for a filing on another connection
  "vatFilingStatus",
  // sulimha-purchase-correct: migration 082, a correction racing a VAT filing on separate connections, the void as sulimhadesk_app
  "sulimhaPurchaseCorrect",
  // sulimha-journal: the general journal, migration 084 on a real database, no credit note on a test invoice
  "sulimhaJournal",
  // reprint-approval: migration 085, two prints on one approval at once, every step written as sulimhadesk_app
  "reprintRequests",
  // change-payment-method: migration 086, a change racing another, a settlement, a drawer close and a refund; the two ledgers after it
  "paymentMethodChange", "paymentMethodLedger",
].map(f => `src/__tests__/${f}.test.ts`);

if (!process.env.TEST_PG_URL) {
  console.error("Set TEST_PG_URL to a superuser URL of a LOCAL PostgreSQL (never the server's), e.g. postgres://postgres@localhost:15545/postgres");
  process.exit(2);
}
if (/sulimhadurbar|cafenexus/i.test(process.env.TEST_PG_URL)) { console.error("REFUSED: TEST_PG_URL looks like the production database."); process.exit(2); }
const all = process.argv.includes("--all");
const extra = process.argv.slice(2).filter(a => a !== "--all");
const r = spawnSync("npx", ["vitest", "run", ...(all ? [] : PG_FILES), ...extra], { stdio: "inherit", shell: process.platform === "win32", env: { ...process.env, TZ: "UTC" } });
process.exit(r.status ?? 1);
