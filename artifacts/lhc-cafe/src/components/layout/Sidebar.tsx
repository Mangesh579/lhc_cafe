import { Link, useLocation } from "wouter";
import { useAuth } from "@/contexts/auth";
import { 
  LayoutDashboard, 
  Coffee, 
  ClipboardList, 
  History, 
  MenuSquare, 
  PackageSearch, 
  Grid2X2, 
  Users, 
  UserCog,
  Settings, 
  LogOut,
  X,
  CalendarCheck,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { UserRole } from "@workspace/api-client-react";
import { allows, gateFor, type Access } from "@/lib/access";

import { ClipboardPen, PartyPopper, Wallet, Receipt, Banknote, BookOpen, HandCoins, Landmark, Truck, BedDouble, Library, ScrollText, GraduationCap, IdCard, Gauge, Download, MessageCircleQuestion, Printer } from "lucide-react";
import { useTicketSignal } from "@/lib/ticketSignal";
import { SOFTWARE_NAME } from "@/lib/release";

const navItems = [
  { group: "Today", href: "/owner", label: "Owner", icon: Gauge, roles: ["admin", "accountant", "supervisor", "head_barista"] },
  { group: "Today", href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista", "accountant"] },
  { group: "Today", href: "/pos", label: "POS", icon: Coffee, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"] },
  { group: "Today", href: "/orders", label: "Active Orders", icon: ClipboardList, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"] },
  { group: "Today", href: "/order-log", label: "Order Log", icon: History, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista", "accountant"] },
  { group: "Today", href: "/reprint-requests", label: "Reprint requests", icon: Printer, roles: ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"] },
  { group: "Stock & menu", href: "/menu", label: "Menu", icon: MenuSquare, roles: ["admin", "supervisor"] },
  { group: "Stock & menu", href: "/inventory", label: "Inventory", icon: PackageSearch, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista", "accountant"] },
  { group: "Stock & menu", href: "/tables", label: "Tables", icon: Grid2X2, roles: ["admin", "supervisor"] },
  { group: "People & school", href: "/loyalty", label: "Loyalty", icon: Users, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"] },
  { group: "People & school", href: "/events", label: "Events", icon: PartyPopper, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"] },
  { group: "System", href: "/users", label: "Users", icon: UserCog, roles: ["admin"] },
  { group: "Money", href: "/expenses", label: "Expenses", icon: Wallet, roles: ["admin", "accountant"] },
  { group: "Today", href: "/cash-drawer", label: "Cash Drawer", icon: Banknote, roles: ["admin", "supervisor", "head_barista", "accountant"] },
  { group: "Money", href: "/ledgers", label: "Ledgers", icon: BookOpen, roles: ["admin", "accountant", "supervisor"] },
  { group: "Money", href: "/receivables", label: "Receivables", icon: HandCoins, roles: ["admin", "accountant", "supervisor", "head_barista"] },
  { group: "People & school", href: "/school", label: "School", icon: GraduationCap, roles: ["admin", "accountant", "supervisor", "head_barista"] },
  { group: "People & school", href: "/payroll", label: "Payroll", icon: IdCard, roles: ["admin", "accountant"] },
  { group: "Money", href: "/chart-of-accounts", label: "Accounting", icon: Library, roles: ["admin", "accountant"] },
  { group: "Money", href: "/accountant-questions", label: "Accountant questions", icon: ClipboardPen, roles: ["admin", "accountant"] },
  { group: "Money", href: "/reports", label: "Reports", icon: ScrollText, roles: ["admin", "accountant"] },
  { group: "Today", href: "/hotel", label: "Hotel", icon: BedDouble, roles: ["admin", "supervisor", "reception", "accountant", "head_barista", "staff", "head_chef", "housekeeping", "ird"] },
  { group: "Money", href: "/settlements", label: "Settlements", icon: Landmark, roles: ["admin", "accountant", "supervisor"] },
  { group: "Stock & menu", href: "/suppliers", label: "Suppliers", icon: Truck, roles: ["admin", "accountant", "supervisor", "head_chef", "head_barista"] },
  { group: "People & school", href: "/staff", label: "Staff", icon: CalendarCheck, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista"] },
  { group: "Money", href: "/data-export", label: "Data export", icon: Download, roles: ["admin", "accountant", "ird"] },
  { group: "System", href: "/tickets", label: "Questions to the admin", icon: MessageCircleQuestion, roles: ["admin", "accountant", "supervisor", "staff", "head_chef", "head_barista", "reception", "housekeeping"] },
  { group: "System", href: "/settings", label: "Settings", icon: Settings, roles: ["admin", "supervisor", "staff", "head_chef", "head_barista", "accountant"] },
];

// audit 2026-11-29: the links come in groups (22 in one list for the admin was hard to scan), and the top bar names
// the page you are on
const GROUPS = ["Today", "Stock & menu", "Money", "People & school", "System"];
export function pageTitle(path: string) {
  if (path.startsWith("/stays/")) return "Hotel";
  if (path.startsWith("/purchases")) return "Suppliers";
  return navItems.find(i => i.href === path)?.label ?? SOFTWARE_NAME;
}
const ROLE_LABEL: Record<string, string> = { admin: "Admin", accountant: "Accountant", supervisor: "Supervisor", staff: "Staff", head_chef: "Head chef", head_barista: "Head barista", reception: "Reception", housekeeping: "Housekeeping", ird: "IRD officer (read only)" };

export function Sidebar({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [location] = useLocation();
  const { user, logout } = useAuth();
  const reprints = useTicketSignal().reprints;

  if (!user) return null;

  const role = user.role || UserRole.staff;
  const access = (user as any).access as Access | undefined; // page access: the menu follows the admin's grid

  return (
    <>
      {/* Backdrop — visible/clickable whenever the sidebar is open, any screen size */}
      <div
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-40 bg-black/40 transition-opacity",
          open ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        )}
      />

      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-50 w-64 flex flex-col bg-sidebar text-sidebar-foreground border-r border-sidebar-border transition-transform duration-200 ease-in-out",
          open ? "translate-x-0" : "-translate-x-full"
        )}
      >
        <div className="p-6 flex items-start justify-between">
          <div>
            <h1 className="text-2xl font-bold text-sidebar-primary">{SOFTWARE_NAME}</h1>
            <p className="text-sm text-sidebar-foreground/70">Sulimha Durbar · LHC Cafe</p>
          </div>
          <Button aria-label="Close menu" variant="ghost" size="icon" onClick={onClose} className="text-sidebar-foreground/70 -mr-2 -mt-1">
            <X className="w-5 h-5" />
          </Button>
        </div>

        <nav aria-label="Main" className="flex-1 px-4 overflow-y-auto">
          {GROUPS.map(group => {
            const items = navItems.filter(item => item.group === group && allows(gateFor(item.href), role, access));
            if (!items.length) return null;
            return (
              <div key={group} className="pb-2">
                <p className="px-3 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-wide text-sidebar-foreground/50 dark:text-sidebar-foreground/60">{group}</p>
                {items.map((item) => {
                  const isActive = location === item.href;
                  const Icon = item.icon;
                  return (
                    <Link key={item.href} href={item.href}>
                      <span
                        onClick={onClose}
                        aria-current={isActive ? "page" : undefined}
                        className={cn(
                          "flex items-center gap-3 px-3 py-2 rounded-md text-sm font-medium transition-colors cursor-pointer",
                          isActive
                            ? "bg-sidebar-accent text-sidebar-accent-foreground"
                            : "text-sidebar-foreground/80 hover:bg-sidebar-accent/50 hover:text-sidebar-foreground"
                        )}
                      >
                        <Icon className="w-4 h-4" />
                        {item.label}
                        {item.href === "/reprint-requests" && !!(reprints?.waiting || reprints?.ready) && (
                          <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                            {reprints.waiting || reprints.ready}<span className="sr-only">{reprints.waiting ? " waiting for approval" : " approved, ready to print"}</span>
                          </span>)}
                      </span>
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>

        <div className="p-4 border-t border-sidebar-border bg-sidebar-accent/20">
          <div className="flex items-center justify-between">
            <div className="flex flex-col">
              <span className="text-sm font-medium">{user.username}</span>
              <span className="text-xs text-sidebar-foreground/60">{ROLE_LABEL[user.role as string] ?? (user as any).roleLabel ?? user.role}</span>
            </div>
            <Button aria-label="Log out" variant="ghost" size="icon" onClick={() => logout()} className="text-sidebar-foreground/80 hover:text-destructive">
              <LogOut className="w-4 h-4" />
            </Button>
          </div>
        </div>
      </aside>
    </>
  );
}