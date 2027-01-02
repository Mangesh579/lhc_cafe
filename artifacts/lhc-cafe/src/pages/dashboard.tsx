import { nepalWall } from "@/lib/bsDate";
import { useGetDashboardStats, useGetDashboardActivity, useGetSalesByDay, type TopMenuItem } from "@workspace/api-client-react";
import { useQuery } from "@tanstack/react-query";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { TicketsCard } from "@/components/TicketsCard";
import { ReprintsCard } from "@/components/ReprintsCard";
import { AlertCircle, Coffee, DollarSign, Package, ShoppingBag, Users, ExternalLink, Activity } from "lucide-react";
import { Bar, BarChart, ResponsiveContainer, XAxis, YAxis, Tooltip } from "recharts";
import { format } from "date-fns";
import { useState, useEffect } from "react";
import { useAuth } from "@/contexts/auth";
import StockRequestsCard from "@/components/StockRequestsCard";
import { CountStatusCard } from "@/components/StockLedger";
import PurchaseRequestsCard from "@/components/PurchaseRequestsCard";
import ServerStatsCard from "@/components/ServerStatsCard";
import ProfitTodayCard from "@/components/ProfitTodayCard";
import ConnectionSpeedCard from "@/components/ConnectionSpeedCard";
import { LoadError } from "@/components/ui/load-error";

type SystemHealth = {
  cloudinary: { storageUsedGB: number; storageLimitGB: number; bandwidthUsedGB: number; bandwidthLimitGB: number; creditsUsed: number; creditsLimit: number; creditsPercent: number } | null;
  email: { sentThisMonth: number; limitPerMonth: number; percent: number };
  database: { pretty: string; bytes: number; limitBytes: number };
  render?: { awake: boolean; region: string; plan: string; dashboardUrl: string };
  links: { railway: string; vercel: string; resend: string; cloudinary: string; render?: string; neon?: string };
};

function UsageBar({ used, total, label, color = "bg-primary" }: { used: number; total: number; label: string; color?: string }) {
  const pct = Math.min(100, Math.round((used / total) * 100));
  const isWarning = pct >= 70;
  const isDanger = pct >= 90;
  const barColor = isDanger ? "bg-destructive" : isWarning ? "bg-amber-500" : color;
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className={`font-medium ${isDanger ? "text-destructive" : isWarning ? "text-amber-700 dark:text-amber-600" : ""}`}>{pct}%</span>
      </div>
      <div className="h-2 bg-muted rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

export default function Dashboard() {
  const { data: stats } = useGetDashboardStats();
  const { data: activityItems } = useGetDashboardActivity({ limit: 10 });
  const { data: salesByDay } = useGetSalesByDay({ days: 7 });
  // small-hardening-2: how many top items to show (the server's default is 50)
  const [topLimit, setTopLimit] = useState("50");
  const { data: topItems } = useQuery<TopMenuItem[]>({
    queryKey: ["dashboard-top-items", topLimit],
    queryFn: async () => {
      const r = await fetch(`${import.meta.env.VITE_API_BASE ?? ""}/api/dashboard/top-items?limit=${topLimit}`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
      if (!r.ok) throw new Error("top items");
      return r.json();
    },
  });
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [healthLoading, setHealthLoading] = useState(true);

  const { user } = useAuth();
  const [healthAgain, setHealthAgain] = useState(0);
  useEffect(() => {
    if (user?.role !== "admin") { setHealthLoading(false); return; }
    setHealthLoading(true);
    const API_BASE = import.meta.env.VITE_API_BASE ?? "";
    fetch(`${API_BASE}/api/system/health`, {
      headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }
    })
      .then(r => r.ok ? r.json() : null)
      .then(d => setHealth(d))
      .catch(() => setHealth(null))
      .finally(() => setHealthLoading(false));
  }, [user, healthAgain]);

  const formatCurrency = (val: number) => `Rs. ${val.toLocaleString()}`;

  return (
    <div className="p-4 sm:p-8 space-y-6 sm:space-y-8 max-w-7xl mx-auto">
      {/* audit 2026-11-29: on a phone the 160 px logo pushed the title over the date */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <img src="/LHC_logo.png" alt="LHC Cafe" className="w-16 h-16 sm:w-40 sm:h-40 rounded-full object-cover shrink-0 dark:ring-1 dark:ring-border dark:brightness-90" />
          <h1 className="text-3xl font-serif font-bold text-foreground">Dashboard</h1>
        </div>
        <div className="text-muted-foreground text-sm">
          {format(nepalWall(), 'EEEE, MMMM do, yyyy')}
        </div>
      </div>

      <TicketsCard />
      <ReprintsCard />
      <StockRequestsCard />
      <CountStatusCard />
      <PurchaseRequestsCard />
      <ProfitTodayCard />
      <ConnectionSpeedCard />

      {/* Stats Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        <Card className="bg-primary text-primary-foreground border-none">
          <CardContent className="p-6">
            <div className="flex items-center justify-between space-y-0 pb-2">
              <p className="text-sm font-medium opacity-90">Today's Sales</p>
              <DollarSign className="h-4 w-4 opacity-70" />
            </div>
            <div className="text-3xl font-bold">{formatCurrency(stats?.todaySales ?? 0)}</div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between space-y-0 pb-2">
              <p className="text-sm font-medium text-muted-foreground">Today's Orders</p>
              <ShoppingBag className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="text-3xl font-bold">{stats?.todayOrders ?? 0}</div>
          </CardContent>
        </Card>


        <Card>
          <CardContent className="p-6">
            <div className="flex items-center justify-between space-y-0 pb-2">
              <p className="text-sm font-medium text-muted-foreground">Pending Orders</p>
              <Coffee className="h-4 w-4 text-muted-foreground" />
            </div>
            <div className="text-3xl font-bold">{stats?.pendingOrders ?? 0}</div>
          </CardContent>
        </Card>


        <Card className={stats?.lowStockCount ? "border-destructive/50" : ""}>
          <CardContent className="p-6">
            <div className="flex items-center justify-between space-y-0 pb-2">
              <p className="text-sm font-medium text-muted-foreground">Low Stock Alerts</p>
              <AlertCircle className={`h-4 w-4 ${stats?.lowStockCount ? "text-destructive" : "text-muted-foreground"}`} />
            </div>
            <div className="text-3xl font-bold">{stats?.lowStockCount ?? 0}</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Sales Chart */}
        <Card className="col-span-1 lg:col-span-2">
          <CardHeader>
            <CardTitle>Weekly Sales</CardTitle>
            <CardDescription>Revenue over the last 7 days</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="h-[300px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={salesByDay ?? []}>
                  <XAxis 
                    dataKey="date" 
                    tickFormatter={(val) => format(nepalWall(val), 'MMM d')}
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis 
                    fontSize={12}
                    tickLine={false}
                    axisLine={false}
                    tickFormatter={(val) => `Rs ${val}`}
                  />
                  <Tooltip 
                    formatter={(value: number) => [formatCurrency(value), "Sales"]}
                    labelFormatter={(label) => format(nepalWall(label), 'MMMM do, yyyy')}
                  />
                  <Bar dataKey="sales" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </CardContent>
        </Card>

        {/* Top Items */}
        <Card>
          <CardHeader>
            <div className="flex items-start justify-between gap-2">
              <div>
                <CardTitle>Top Items</CardTitle>
                <CardDescription>Best selling menu items</CardDescription>
              </div>
              <Select value={topLimit} onValueChange={setTopLimit}>
                <SelectTrigger className="w-28" aria-label="How many top items to show"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {["10", "50", "100", "200"].map(n => <SelectItem key={n} value={n}>Top {n}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-4 max-h-[28rem] overflow-y-auto pr-1">
              {topItems?.map((item, i) => (
                <div key={item.menuItemId} className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="w-6 h-6 rounded-full bg-secondary text-secondary-foreground flex items-center justify-center text-xs font-bold">
                      {i + 1}
                    </div>
                    <div>
                      <p className="text-sm font-medium">{item.name}</p>
                      <p className="text-xs text-muted-foreground">{item.totalSold} sold</p>
                    </div>
                  </div>
                  <div className="text-sm font-medium">
                    {formatCurrency(item.totalRevenue)}
                  </div>
                </div>
              ))}
              {!topItems?.length && (
                <p className="text-sm text-muted-foreground text-center py-4">No data available</p>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
      
      <ServerStatsCard />

      {/* System Health */}
      {user?.role === "admin" && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle className="flex items-center gap-2"><Activity className="w-5 h-5" /> System Health</CardTitle>
              <CardDescription>Platform usage across all services</CardDescription>
            </div>
          </CardHeader>
          <CardContent>
            {healthLoading ? (
              <p className="text-sm text-muted-foreground">Loading usage data…</p>
            ) : !health ? (
              <LoadError text="Could not load the usage data. Try again." onRetry={() => setHealthAgain(n => n + 1)} />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">

                {/* Cloudinary */}
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="text-sm font-semibold">Cloudinary Media</h4>
                    <a href={health.links.cloudinary} target="_blank" rel="noopener noreferrer" data-tap className="text-xs text-muted-foreground hover:text-primary-text flex items-center gap-1">
                      Dashboard <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                  {health.cloudinary ? (
                    <div className="space-y-3">
                      <UsageBar used={health.cloudinary.creditsUsed} total={health.cloudinary.creditsLimit} label={`Credits: ${health.cloudinary.creditsUsed.toFixed(1)} / ${health.cloudinary.creditsLimit}`} />
                      <UsageBar used={health.cloudinary.storageUsedGB} total={health.cloudinary.storageLimitGB} label={`Storage: ${health.cloudinary.storageUsedGB.toFixed(2)} GB / ${health.cloudinary.storageLimitGB} GB`} />
                      <UsageBar used={health.cloudinary.bandwidthUsedGB} total={health.cloudinary.bandwidthLimitGB} label={`Bandwidth: ${health.cloudinary.bandwidthUsedGB.toFixed(2)} GB / ${health.cloudinary.bandwidthLimitGB} GB`} />
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">Set CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET in the server .env to see usage.</p>
                  )}
                </div>

                {/* Email + Database */}
                <div className="space-y-6">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-semibold">Resend Email</h4>
                      <a href={health.links.resend} target="_blank" rel="noopener noreferrer" data-tap className="text-xs text-muted-foreground hover:text-primary-text flex items-center gap-1">
                        Dashboard <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    <UsageBar used={health.email.sentThisMonth} total={health.email.limitPerMonth} label={`OTPs sent: ${health.email.sentThisMonth} / ${health.email.limitPerMonth} this month`} />
                    <p className="text-xs text-muted-foreground">Free tier: 3,000 emails/month</p>
                  </div>

                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <h4 className="text-sm font-semibold">Database (PostgreSQL on the server PC)</h4>
                      <a hidden href={(health as any).links?.neon ?? "https://console.neon.tech"} target="_blank" rel="noopener noreferrer" data-tap className="text-xs text-muted-foreground hover:text-primary-text flex items-center gap-1">
                        Dashboard <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                    {/* audit 2026-11-29: the database runs on LHC's own server; the old 0.5 GB "free tier" bar would one day look full for no reason */}
                    <p className="text-sm">Size: <strong>{health.database.pretty}</strong></p>
                    <p className="text-xs text-muted-foreground">Backed up nightly to Google Drive (the Owner page warns when the backup is late).</p>
                  </div>
                </div>

                {/* Railway + Vercel links */}
                <div className="space-y-4">
                  <h4 className="text-sm font-semibold">Platform Links</h4>
                  <p className="text-xs text-muted-foreground">These platforms don't expose public usage APIs — check their dashboards directly.</p>
                  <div className="space-y-2">

                    <a href={health.links.vercel} target="_blank" rel="noopener noreferrer"
                      className="flex items-center justify-between p-3 rounded-md border hover:bg-muted/50 transition-colors">
                      <div>
                        <p className="text-sm font-medium">Vercel</p>
                        <p className="text-xs text-muted-foreground">Frontend hosting · Bandwidth · Free tier</p>
                      </div>
                      <ExternalLink className="w-4 h-4 text-muted-foreground" />
                    </a>

                  </div>
                </div>

              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* Recent Activity */}
      <Card>
        <CardHeader>
          <CardTitle>Recent Activity</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-6">
            {activityItems?.map((activity) => (
              <div key={activity.id} className="flex items-start gap-4">
                <div className="w-2 h-2 mt-2 rounded-full bg-primary" />
                <div>
                  <p className="text-sm text-foreground">{activity.message}</p>
                  <p className="text-xs text-muted-foreground">
                    {format(nepalWall(activity.createdAt), 'MMM d, h:mm a')}
                  </p>
                </div>
              </div>
            ))}
            {!activityItems?.length && (
              <p className="text-sm text-muted-foreground text-center py-4">No recent activity</p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
