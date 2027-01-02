// Page access (owner, 2026-12-02): what the signed-in user may view and edit, from /auth/me (the admin's grid in
// Users > Page access). The server enforces it on every request; the menu, the page guards and the buttons follow it.
import { useAuth } from "@/contexts/auth";

// Build 11: acts = every action the role has on the page (view, add, change, delete, approve...); edit = the everyday work
export type Access = Record<string, { view: boolean; edit: boolean; acts?: string[] }>;
export type Gate = { areas: string[]; level?: "view" | "edit"; orRoles?: string[]; orRequester?: boolean; orAct?: [string, string] } | { roles: string[]; custom?: boolean };

// Each page and the areas that open it (any one is enough). Pages with fixed rules keep a role list.
export const PAGE_GATE: Record<string, Gate> = {
  "/owner": { areas: ["owner"] },
  "/dashboard": { areas: ["dashboard"] },
  "/pos": { areas: ["pos"] },
  "/orders": { areas: ["pos"] },
  "/order-log": { areas: ["order_log"] },
  "/menu": { areas: ["menu"] },
  "/inventory": { areas: ["stock_kitchen", "stock_drinks"] }, // Build 10: either department opens it; it shows only the department(s) the role sees
  "/tables": { areas: ["tables"] },
  "/loyalty": { areas: ["loyalty"] },
  "/events": { areas: ["events"] },
  "/users": { roles: ["admin"] },
  "/expenses": { areas: ["expenses"] },
  "/cash-drawer": { areas: ["cash_drawer"] },
  "/ledgers": { areas: ["ledgers"] },
  "/receivables": { areas: ["receivables"] },
  "/accounts/conversion": { roles: ["admin", "accountant"] },
  "/school": { areas: ["school", "school_setup", "school_reports"] },
  "/payroll": { areas: ["payroll"] },
  "/chart-of-accounts": { areas: ["accounts"] },
  "/reprint-requests": { areas: ["reprints"] }, // everyone's own requests; "Approve bill reprints" sees all
  "/accountant-questions": { areas: ["accountant_questions"] },
  "/reports": { areas: ["reports"] },
  "/hotel": { areas: ["hotel_rooms", "hotel_desk", "housekeeping", "hotel_money", "hotel_platform", "hotel_books", "usd_rate", "sulimha_registers", "hotel_setup"], orRoles: ["ird"] },
  "/stays": { areas: ["hotel_rooms", "hotel_desk", "pos"] },
  "/settlements": { areas: ["settlements"] },
  "/suppliers": { areas: ["suppliers", "purchases"] },
  // a role with a department's stock and ingredients (edit) enters a bill for approval (migration 043; Build 10: from the grid,
  // by default the head chef and the head barista; the server keeps them to their department)
  // Build 13: and a role that records purchases without a bill
  "/purchases/new": { areas: ["purchases"], level: "edit", orRequester: true, orAct: ["purchases", "cash_voucher_add"] },
  "/staff": { areas: ["staff", "shifts"] },
  "/data-export": { roles: ["admin", "accountant", "ird"] }, // Build 3 Part D (fixed in the API too); Build 5 Part D: the IRD officer's read-only login
  "/settings": { roles: ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista"], custom: true },
  // help-tickets: every login asks the admin and reads its own answers (not the IRD officer); the board inside follows Help requests
  "/tickets": { roles: ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"], custom: true }, // Build 14: a role of your own too (the password change)
};

// Build 14: a role the admin made in Users > Roles ("custom:<id>"); it has only what its bundles give
export const isCustomRole = (role: string) => role.startsWith("custom:");
// where a login starts: the admin on the Owner page, everyone else on the Dashboard, or else the first page it can open
export function startPage(role: string, access: Access | undefined): string {
  if (role === "admin") return "/owner";
  return ["/dashboard", ...Object.keys(PAGE_GATE)].find(p => allows(PAGE_GATE[p], role, access)) ?? "/settings";
}

export function gateFor(path: string): Gate | undefined {
  if (PAGE_GATE[path]) return PAGE_GATE[path];
  const prefix = Object.keys(PAGE_GATE).filter(p => path.startsWith(p + "/")).sort((a, b) => b.length - a.length)[0];
  return prefix ? PAGE_GATE[prefix] : undefined;
}

export function allows(gate: Gate | undefined, role: string, access: Access | undefined): boolean {
  if (!gate || role === "admin") return true;
  if ("roles" in gate) return gate.roles.includes(role) || (!!gate.custom && isCustomRole(role));
  if (gate.orRoles?.includes(role)) return true;
  if (gate.orRequester && requestDepts(role, access).length) return true;
  if (gate.orAct && has(role, access, gate.orAct[0], gate.orAct[1])) return true;
  // a level not set means View; an area with Edit only (e.g. hotel settings) opens with Edit
  return gate.areas.some(a => !!access?.[a]?.[gate.level ?? "view"] || !!access?.[a]?.edit);
}

// Build 10: kitchen and drinks stock are separate areas. Ingredients are stored "kitchen" or "drink".
export type Dept = "kitchen" | "drink";
const areaOf = (family: "stock" | "ingredients", d: Dept) => `${family}_${d === "kitchen" ? "kitchen" : "drinks"}`;
// level: view, edit, or a Build 11 action (delete, approve...), the same rule as the API's can()
const has = (role: string, access: Access | undefined, area: string, level: string) => {
  if (role === "admin") return true;
  const x = access?.[area];
  if (level === "view" || level === "edit") return !!x?.[level] || (level === "view" && !!x?.edit);
  return !!x?.acts?.includes(level);
};
// who sends a purchase bill for approval, and for which departments (the API's requestDepts in routes/purchaseRequests.ts):
// not a department it approves (Build 11: "Approve purchase-bill requests" on that stock page)
export function requestDepts(role: string, access: Access | undefined): Dept[] {
  return (["kitchen", "drink"] as Dept[]).filter(d => !has(role, access, areaOf("stock", d), "purchase_approve") && has(role, access, areaOf("stock", d), "edit") && has(role, access, areaOf("ingredients", d), "edit"));
}

export function useAccess() {
  const { user } = useAuth();
  const role = (user?.role as string | undefined) ?? "";
  const access = (user as any)?.access as Access | undefined;
  const can = (area: string, level: string = "view") => has(role, access, area, level);
  const sees = (d: Dept) => can(areaOf("stock", d));
  const writes = (d: Dept) => can(areaOf("ingredients", d), "edit");
  // the department a stock screen opens on: the one whose ingredients the role edits, else the kitchen when it sees it
  const homeDept: Dept = sees("kitchen") && (writes("kitchen") || !writes("drink")) ? "kitchen" : "drink";
  return { role, access, can, sees, writes, homeDept, requestDepts: requestDepts(role, access), page: (path: string) => allows(gateFor(path), role, access) };
}
