import { useState } from "react";
import { allows, gateFor, startPage, type Access } from "@/lib/access";
import { Switch, Route, Router as WouterRouter, useLocation, Redirect } from "wouter";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { DemoBanner } from "@/components/DemoBanner";
import { UpdateNotice } from "@/components/UpdateNotice";
import { Toaster } from "@/components/ui/toaster";
import { AskHost } from "@/components/ui/ask";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AuthProvider, useAuth } from "@/contexts/auth";
import { NotificationProvider } from "@/contexts/notifications";
import NotFound from "@/pages/not-found";
import { lazyPage, PageLoader } from "@/lib/lazyPage";
import { Sidebar, pageTitle } from "@/components/layout/Sidebar";
import { Button } from "@/components/ui/button";
import { Menu, HelpCircle } from "lucide-react";
import { Link } from "wouter";
const Staff = lazyPage(() => import("@/pages/staff"));
const Dashboard = lazyPage(() => import("@/pages/dashboard"));
const POS = lazyPage(() => import("@/pages/pos"));
const Orders = lazyPage(() => import("@/pages/orders"));
const OrderLog = lazyPage(() => import("@/pages/order-log"));
const MenuPage = lazyPage(() => import("@/pages/menu"));
const Inventory = lazyPage(() => import("@/pages/inventory"));
const Expenses = lazyPage(() => import("@/pages/expenses"));
const CashDrawer = lazyPage(() => import("@/pages/cash-drawer"));
const Ledgers = lazyPage(() => import("@/pages/ledgers"));
const Receivables = lazyPage(() => import("@/pages/receivables"));
const School = lazyPage(() => import("@/pages/school"));
const Payroll = lazyPage(() => import("@/pages/payroll"));
const Owner = lazyPage(() => import("@/pages/owner"));
const Settlements = lazyPage(() => import("@/pages/settlements"));
const Hotel = lazyPage(() => import("@/pages/hotel"));
const StayFolio = lazyPage(() => import("@/pages/stay-folio"));
const ChartOfAccounts = lazyPage(() => import("@/pages/chart-of-accounts"));
const AccountantQuestions = lazyPage(() => import("@/pages/accountant-questions"));
const Reports = lazyPage(() => import("@/pages/reports"));
const Suppliers = lazyPage(() => import("@/pages/suppliers"));
const PurchaseBill = lazyPage(() => import("@/pages/purchase-bill"));
const AccountConversion = lazyPage(() => import("@/pages/account-conversion"));
const Tables = lazyPage(() => import("@/pages/tables"));
const Loyalty = lazyPage(() => import("@/pages/loyalty"));
const Events = lazyPage(() => import("@/pages/events"));
const Settings = lazyPage(() => import("@/pages/settings"));
const Help = lazyPage(() => import("@/pages/help"));
const Tickets = lazyPage(() => import("@/pages/tickets"));
import { ReprintsWaiting } from "@/components/ReprintsCard";
const ReprintRequests = lazyPage(() => import("@/pages/reprint-requests"));
const DataExport = lazyPage(() => import("@/pages/data-export"));

const Users = lazyPage(() => import("@/pages/users"));
import Login from "@/pages/login";
const PublicOrder = lazyPage(() => import("@/pages/public-order"));
import { SOFTWARE_NAME } from "@/lib/release";
import { ThemeProvider } from "next-themes";
import { ThemeMenu } from "@/components/ThemeMenu";
import { AskAdminButton, AskAdminHost, askAdmin, mayAsk } from "@/components/AskAdmin";

function AppLayout({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  const [location] = useLocation();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  if (!user) return null; // Will redirect to login

  return (
    <div className="flex h-dvh bg-background print:block print:h-auto">
      <Sidebar open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Top bar with hamburger trigger — shown on every screen size */}
        <div className="flex items-center gap-3 px-4 h-14 border-b bg-card shrink-0 print:hidden">
          <Button aria-label="Open menu" variant="ghost" size="icon" onClick={() => setSidebarOpen(true)}>
            <Menu className="w-5 h-5" />
          </Button>
          <ReprintsWaiting />
          <span className="text-xs text-muted-foreground hidden sm:inline">{SOFTWARE_NAME}</span>
          <span className="text-xs text-muted-foreground hidden sm:inline" aria-hidden="true">/</span>
          <h2 className="font-semibold text-sm">{location === "/help" ? "Help" : location === "/data-export" ? "Data export" : pageTitle(location)}</h2>
          {/* Build 3 Part B (6 ढ): the user manual, for every role */}
          <div className="ml-auto flex items-center gap-1">
          <AskAdminButton />
          <ThemeMenu />
          <Link href="/help" className="inline-flex h-9 items-center gap-1.5 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <HelpCircle className="h-4 w-4" aria-hidden="true" /><span>Help</span>
          </Link>
          </div>
        </div>
        <main className="flex-1 overflow-y-auto print:overflow-visible">
          <PageLoader key={location}>{children}</PageLoader>
        </main>
      </div>
    </div>
  );
}

// speed 2026-11-30: data a page just loaded is reused for 10 s when you move between pages (a change still refreshes it
// at once, and polling screens keep their own interval)
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000 } } });

function Router() {
  const { token, isLoading, user } = useAuth();
  const [location] = useLocation();

  if (isLoading) {
    return <div className="flex h-screen items-center justify-center">Loading...</div>;
  }

  // Public route does not need layout
  if (location.startsWith("/order/")) {
    return (
      <Switch>
        <Route path="/order/:token">{(params) => <PageLoader><PublicOrder params={params as { token: string }} /></PageLoader>}</Route>
      </Switch>
    );
  }

  // Login page without layout
  if (location === "/login" || !token) {
    return (
      <Switch>
        <Route path="/login" component={Login} />
        <Route component={Login} />
      </Switch>
    );
  }

  // Sulimha Durbar's reception (2026-11-26) uses the Stays page only, whatever address is opened
  // Step 10 H1: the Hotel page replaced Room Stays; a stay's folio stays at /stays/:id. The housekeeping role (not used yet)
  // sees the Housekeeping tab only.
  const r = user?.role as string | undefined;
  // Build 5 Part D: an IRD officer's read-only login: the Hotel page's Registers, the Data export and Help, nothing else
  if (r === "ird") {
    return <AppLayout><Switch><Route path="/hotel" component={Hotel} /><Route path="/data-export" component={DataExport} /><Route path="/help" component={Help} /><Route><Redirect to="/hotel?tab=registers" /></Route></Switch></AppLayout>;
  }
  if (r === "reception" || r === "housekeeping") {
    return <AppLayout><Switch>{r === "reception" && <Route path="/stays/:id" component={StayFolio} />}<Route path="/hotel" component={Hotel} /><Route path="/help" component={Help} /><Route path="/tickets" component={Tickets} /><Route path="/reprint-requests" component={ReprintRequests} /><Route><Redirect to="/hotel" /></Route></Switch></AppLayout>;
  }

  // Page access: a page the admin's grid does not open for this role says so instead of rendering (the API refuses it too)
  if (user && !allows(gateFor(location), user.role as string, (user as any).access as Access | undefined)) {
    // Build 14: a role without the Dashboard (one of the admin's own roles) starts on the first page it can open
    const start = startPage(user.role as string, (user as any).access as Access | undefined);
    if (location === "/dashboard" && start !== "/dashboard") return <Redirect to={start} />;
    return <AppLayout><NoAccess /></AppLayout>;
  }

  // Protected routes
  return (
    <AppLayout>
      <Switch>
        <Route path="/dashboard" component={Dashboard} />
        <Route path="/pos" component={POS} />
        <Route path="/orders" component={Orders} />
        <Route path="/order-log" component={OrderLog} />
        <Route path="/menu" component={MenuPage} />
        <Route path="/inventory" component={Inventory} />
        <Route path="/expenses" component={Expenses} />
        <Route path="/accounts/conversion" component={AccountConversion} />
        {/* Monthly accounts were retired on 2026-11-24; the old address opens Receivables */}
        <Route path="/accounts"><Redirect to="/receivables" /></Route>
        <Route path="/cash-drawer" component={CashDrawer} />
        <Route path="/ledgers" component={Ledgers} />
        <Route path="/receivables" component={Receivables} />
        <Route path="/school" component={School} />
        <Route path="/payroll" component={Payroll} />
        <Route path="/owner" component={Owner} />
        <Route path="/settlements" component={Settlements} />
        <Route path="/hotel" component={Hotel} />
        <Route path="/stays"><Redirect to="/hotel" /></Route>
        <Route path="/stays/:id" component={StayFolio} />
        <Route path="/chart-of-accounts" component={ChartOfAccounts} />
        <Route path="/accountant-questions" component={AccountantQuestions} />
        <Route path="/reports" component={Reports} />
        <Route path="/suppliers" component={Suppliers} />
        <Route path="/purchases/new" component={PurchaseBill} />
        <Route path="/tables" component={Tables} />
        <Route path="/loyalty" component={Loyalty} />
        <Route path="/events" component={Events} />
        <Route path="/users" component={Users} />
        <Route path="/settings" component={Settings} />
        <Route path="/help" component={Help} />
        <Route path="/tickets" component={Tickets} />
        <Route path="/reprint-requests" component={ReprintRequests} />
        <Route path="/data-export" component={DataExport} />
        <Route path="/staff" component={Staff} />
        <Route path="/" component={Dashboard} />
        <Route component={NotFound} />
      </Switch>
    </AppLayout>
  );
}

// Dark mode (owner, 2026-12-22): Light by default; the guests' QR page is always Light, whatever a staff login chose in this browser
const GUEST_PAGE = typeof window !== "undefined" && window.location.pathname.includes("/order/");

function App() {
  return (
    <ThemeProvider attribute="class" storageKey="sulimhadesk-theme" defaultTheme="light" enableSystem enableColorScheme={false} disableTransitionOnChange forcedTheme={GUEST_PAGE ? "light" : undefined}>
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <WouterRouter base={import.meta.env.BASE_URL?.replace(/\/$/, "") || ""}>
          <AuthProvider>
            <NotificationProvider>
              <Router />
              <AskAdminHost />
            </NotificationProvider>
          </AuthProvider>
        </WouterRouter>
        <Toaster />
        <UpdateNotice />
        <AskHost />
        <DemoBanner />
      </TooltipProvider>
    </QueryClientProvider>
    </ThemeProvider>
  );
}

export default App;

function NoAccess() {
  const [location] = useLocation();
  const { user } = useAuth();
  // help-tickets: ask the admin from here, the page already named
  return (
    <div className="p-6 max-w-lg mx-auto mt-10 text-center space-y-3">
      <h1 className="text-2xl font-serif font-bold">No access to this page</h1>
      <p className="text-sm text-muted-foreground">Your role cannot open this page. If you need it for your work, ask the admin: they decide in Users &gt; Page access.</p>
      <div className="flex flex-wrap items-center justify-center gap-3">
        {mayAsk(user?.role as string | undefined) && <Button onClick={() => askAdmin(`I need to open ${pageTitle(location)} for my work because `)}>Ask admin for access</Button>}
        <a href="/dashboard" className="inline-flex min-h-10 items-center text-sm underline">Go to the start page</a>
      </div>
    </div>
  );
}
