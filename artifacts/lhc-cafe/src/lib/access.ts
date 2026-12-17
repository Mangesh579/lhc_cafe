// Page access (owner, 2026-12-02): what the signed-in user may view and edit, from /auth/me (the admin's grid in
// Users > Page access). The server enforces it on every request; the menu, the page guards and the buttons follow it.
import { useAuth } from "@/contexts/auth";

export type Access = Record<string, { view: boolean; edit: boolean }>;
export type Gate = { areas: string[]; level?: "view" | "edit"; orRoles?: string[] } | { roles: string[] };

// Each page and the areas that open it (any one is enough). Pages with fixed rules keep a role list.
export const PAGE_GATE: Record<string, Gate> = {
  "/owner": { areas: ["owner"] },
  "/dashboard": { areas: ["dashboard"] },
  "/pos": { areas: ["pos"] },
  "/orders": { areas: ["pos"] },
  "/order-log": { areas: ["order_log"] },
  "/menu": { areas: ["menu"] },
  "/inventory": { areas: ["inventory"] },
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
  "/payroll": { roles: ["admin", "accountant"] },
  "/chart-of-accounts": { areas: ["accounts"] },
  "/reports": { areas: ["reports"] },
  "/hotel": { areas: ["hotel_rooms", "hotel_desk", "housekeeping", "hotel_money", "hotel_platform", "hotel_books", "usd_rate", "sulimha_registers", "hotel_setup"], orRoles: ["ird"] },
  "/stays": { areas: ["hotel_rooms", "hotel_desk", "pos"] },
  "/settlements": { areas: ["settlements"] },
  "/suppliers": { areas: ["suppliers", "purchases"] },
  // the head chef and head barista enter a bill for approval (migration 043; the server keeps them to their department)
  "/purchases/new": { areas: ["purchases"], level: "edit", orRoles: ["head_chef", "head_barista"] },
  "/staff": { areas: ["staff", "shifts"] },
  "/data-export": { roles: ["admin", "accountant", "ird"] }, // Build 3 Part D (fixed in the API too); Build 5 Part D: the IRD officer's read-only login
  "/settings": { roles: ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista"] },
};

export function gateFor(path: string): Gate | undefined {
  if (PAGE_GATE[path]) return PAGE_GATE[path];
  const prefix = Object.keys(PAGE_GATE).filter(p => path.startsWith(p + "/")).sort((a, b) => b.length - a.length)[0];
  return prefix ? PAGE_GATE[prefix] : undefined;
}

export function allows(gate: Gate | undefined, role: string, access: Access | undefined): boolean {
  if (!gate || role === "admin") return true;
  if ("roles" in gate) return gate.roles.includes(role);
  if (gate.orRoles?.includes(role)) return true;
  // a level not set means View; an area with Edit only (e.g. hotel settings) opens with Edit
  return gate.areas.some(a => !!access?.[a]?.[gate.level ?? "view"] || !!access?.[a]?.edit);
}

export function useAccess() {
  const { user } = useAuth();
  const role = (user?.role as string | undefined) ?? "";
  const access = (user as any)?.access as Access | undefined;
  const can = (area: string, level: "view" | "edit" = "view") => role === "admin" || !!access?.[area]?.[level] || (level === "view" && !!access?.[area]?.edit);
  return { role, access, can, page: (path: string) => allows(gateFor(path), role, access) };
}
