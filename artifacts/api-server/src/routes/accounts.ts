import { Router } from "express";
import { db, loyaltyCustomersTable } from "@workspace/db";
import { eq, or, ilike } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { MONTHLY_RETIRED_MSG } from "../lib/monthlyRetired";
import { mayReq, isCustomRole } from "../lib/access";
import { logActivity } from "../lib/activity";

// Monthly accounts were retired on 2026-11-24 (every open bill was converted into credit invoices).
// Old account bills, converted bills and the conversion history stay readable elsewhere
// (Order Log, Receivables > Converted monthly bills, GET /accounts/conversions). Nothing here deletes data.
const router = Router();

// The monthly-account list is gone; customer balances are on Receivables.
router.get("/accounts", authenticate, async (_req: AuthRequest, res): Promise<void> => {
  res.status(410).json({ error: MONTHLY_RETIRED_MSG });
});

// Search loyalty customers (name or phone); used by "Add customer", the Pay dialog's credit search and Receivables
// Step 8 hardening (7.1): only the roles whose pages pick a customer (the till, Receivables, Stays, School, Chart of
// Accounts). Build 11: phone numbers follow the page "Customer phone numbers in searches" (before: every role here but staff)
const CUSTOMER_PICK_ROLES = ["admin", "accountant", "supervisor", "head_barista", "staff", "reception"];
const PICK_PAGES = ["pos", "receivables", "hotel_desk", "school", "accounts"];
router.get("/accounts/customers", authenticate, async (req: AuthRequest, res): Promise<void> => {
  const role = (req.user?.role as string | undefined) ?? "";
  // Build 14: a custom role searches when it can open a page that picks a customer (the till, Receivables, Stays, School,
  // Chart of Accounts); the built-in roles keep the fixed list
  const pick = CUSTOMER_PICK_ROLES.includes(role) || (isCustomRole(role) && PICK_PAGES.some(a => mayReq(req, a, "view")));
  if (!pick) { res.status(403).json({ error: "Not allowed" }); return; }
  const q = String(req.query.search ?? "").trim();
  const rows = await db
    // every customer: members, hotel guests and Sulimha Durbar (Record receipt and Wrong customer pick from here)
    .select({ id: loyaltyCustomersTable.id, name: loyaltyCustomersTable.name, phone: loyaltyCustomersTable.phone, kind: loyaltyCustomersTable.kind, archived: loyaltyCustomersTable.archived })
    .from(loyaltyCustomersTable)
    .where(q ? or(ilike(loyaltyCustomersTable.name, `%${q}%`), ilike(loyaltyCustomersTable.phone, `%${q}%`)) : undefined)
    .orderBy(loyaltyCustomersTable.name)
    .limit(30);
  res.json(mayReq(req, "customer_phones", "view") ? rows : rows.map(({ phone: _p, ...r }) => r));
});

// Nobody can become a monthly account any more. Turning the old flag off is still allowed (it changes nothing else).
router.patch("/accounts/:id", authenticate, async (req: AuthRequest, res): Promise<void> => {
  if (req.body?.paysMonthly !== false) { res.status(410).json({ error: MONTHLY_RETIRED_MSG }); return; }
  const role = req.user?.role as string | undefined;
  if (!["admin", "supervisor", "head_barista"].includes(role ?? "")) { res.status(403).json({ error: "Not allowed" }); return; }
  const id = parseInt(Array.isArray(req.params.id) ? req.params.id[0] : req.params.id, 10);
  const [c] = await db.update(loyaltyCustomersTable).set({ paysMonthly: false }).where(eq(loyaltyCustomersTable.id, id)).returning({ name: loyaltyCustomersTable.name });
  if (c) logActivity(req, { page: "receivables", action: "change", what: `Turned off the old monthly-account mark on ${c.name}`, refType: "customer", refId: id });
  res.json({ success: true });
});

export default router;
