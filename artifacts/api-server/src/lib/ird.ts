// Build 5 / B5 Part D (procedure 7 क (2), 9 क): a read-only login for an officer of the Inland Revenue Department (role "ird").
// Fixed in code, never in the admin's grid, so it can never be given more: authenticate lets an IRD login reach only the
// routes below (all GET), and the handlers that check roles themselves (the Data export, the report downloads) list it too.
// What it sees: Sulimha's Sales register, Master bill and Corrected and cancelled; Sulimha's audit trail; the Data export
// (Sulimha's and the hotel's sets only, exported, never changed); Help (a screen with no API). Nothing of the café, LHC, staff,
// payroll, suppliers, stock, settings, users or backups, and no guest ID numbers (no route below returns them).
// Not offered: printing or reprinting a single invoice, credit note or receipt (a print writes the print log, and a reprint
// is the admin's), and changing its own password (the admin sets and resets it).
// Every sign-in (and refused sign-in) and every export of an IRD login is in audit_log as "sulimha ird ...", so Sulimha's audit
// trail (sulimhaAuditAction) shows it.
import { db, irdLoginsTable } from "@workspace/db";
import { eq } from "drizzle-orm";
import { nepalDay } from "./ledgerData";

export const IRD_ROLE = "ird";
export const IRD_ROUTES = [
  "GET /auth/me",
  "GET /reports/hotel-sales-register", "GET /reports/hotel-master-bill", "GET /reports/hotel-corrections",
  "GET /hotel/books/audit-trail",
  "GET /reports/export/:report", // only the reports in IRD_EXPORTS (routes/reports.ts)
  "GET /data-export/sets", "GET /data-export/:set",
] as const;
export const IRD_EXPORTS = ["hotel-sales-register", "hotel-master-bill", "hotel-corrections", "sulimha-audit-trail"] as const;
const ROUTES = new Set<string>(IRD_ROUTES);

export function irdRefusal(key: string): string | null {
  return ROUTES.has(key) ? null : "An IRD login can only open Sulimha's registers, its audit trail, the Data export and Help.";
}
export const irdExport = (report: string) => (IRD_EXPORTS as readonly string[]).includes(report);

// the login's last day (a Nepal day), or null for no end
export async function irdExpiresOn(userId: number): Promise<string | null> {
  const [r] = await db.select({ e: irdLoginsTable.expiresOn }).from(irdLoginsTable).where(eq(irdLoginsTable.userId, userId));
  return r?.e ?? null;
}
export const irdExpired = (expiresOn: string | null, now = new Date()) => !!expiresOn && nepalDay(now) > expiresOn;
