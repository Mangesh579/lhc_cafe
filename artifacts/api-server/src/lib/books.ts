// H2b slice 1 (owner, 2026-12-07; migration 046): two businesses, two books in one ledger. LHC's pages and routes are fixed to
// the lhc book; Sulimha Durbar's (Hotel > Accounts, /hotel/books/*) to sulimha. No report, total or dashboard adds the two
// together. Every ledger query names its book (__tests__/ledgerBookLint.test.ts fails otherwise).
export type Book = "lhc" | "sulimha";
export const LHC: Book = "lhc";
export const SULIMHA: Book = "sulimha";
