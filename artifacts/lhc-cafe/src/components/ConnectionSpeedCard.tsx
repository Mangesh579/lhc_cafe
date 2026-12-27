// Speed (2026-11-30): the admin's Speed card. It measures from the device it is opened on: this device to the server
// through the tunnel (and the café-network route once set up), the server itself, and the slowest API calls.
import { useState, useCallback } from "react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/contexts/auth";
import { Gauge } from "lucide-react";
import { rawFetch, getRouteInfo } from "@/lib/apiRoute";

const TUNNEL_BASE = String(import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");
const LAN_BASE = String(import.meta.env.VITE_LAN_API_BASE ?? "").replace(/\/$/, "");
type Timing = { typical: number; worst: number } | null;

async function pingOnce(base: string): Promise<number | null> {
  const t = performance.now();
  try {
    const r = await rawFetch(`${base}/api/speed/ping?x=${Date.now()}-${Math.random().toString(36).slice(2)}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    if (!r.ok) return null;
    await r.arrayBuffer();
    return performance.now() - t;
  } catch { return null; }
}
async function measure(base: string): Promise<Timing> {
  const times: number[] = [];
  for (let i = 0; i < 5; i++) { const v = await pingOnce(base); if (v != null) times.push(v); }
  if (!times.length) return null;
  times.sort((a, b) => a - b);
  return { typical: times[Math.floor(times.length / 2)], worst: times[times.length - 1] };
}
const fmt = (ms: number | null | undefined) => ms == null ? "unreachable" : ms < 10 ? `${ms.toFixed(1)} ms` : `${Math.round(ms)} ms`;
const tone = (ms: number | null | undefined) => ms == null ? "text-red-600" : ms < 120 ? "text-green-700" : ms < 300 ? "text-amber-700" : "text-red-600";

export default function ConnectionSpeedCard() {
  const { user } = useAuth();
  const isAdmin = (user?.role as string | undefined) === "admin";
  const [tun, setTun] = useState<Timing | undefined>(undefined);
  const [lan, setLan] = useState<Timing | undefined>(undefined);
  const [srv, setSrv] = useState<any | null>(null);
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      setTun(await measure(TUNNEL_BASE));
      if (LAN_BASE) setLan(await measure(LAN_BASE));
      try {
        const r = await fetch(`${TUNNEL_BASE}/api/speed/server`, { headers: { Authorization: `Bearer ${localStorage.getItem("lhc_token")}` } });
        setSrv(r.ok ? await r.json() : null);
      } catch { setSrv(null); }
    } finally { setBusy(false); }
  }, []);

  // speed (owner, 2026-12-23): only on a button press; it made 6 calls one after another on every Dashboard open
  const tested = tun !== undefined || busy;
  if (!isAdmin) return null;
  const route = getRouteInfo();

  let verdict = busy ? "Measuring…" : "Press Test the connection to measure it from this device.";
  if (tun !== undefined) {
    if (tun == null) verdict = "This device can't reach the server through the tunnel right now.";
    else if (srv && srv.dbMs >= 50) verdict = "The database is slow. See the slowest calls below.";
    else if (lan && tun.typical > 150 && lan.typical * 3 < tun.typical) verdict = `The café-network route is about ${Math.round(tun.typical / Math.max(lan.typical, 1))} times faster than the tunnel.`;
    else if (tun.typical >= 250 && !LAN_BASE) verdict = "Most of the delay is the internet tunnel, not the server. A direct route over the café network removes it (see docs/SPEED.md).";
    else if (tun.typical >= 250) verdict = "The tunnel is slow and the café-network route isn't reachable from this device.";
    else if (tun.typical >= 120) verdict = "The connection is acceptable, a little slow.";
    else verdict = "The connection is fast.";
  }

  return (
    <Card>
      <CardContent className="p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2"><Gauge className="w-4 h-4 text-muted-foreground" aria-hidden /><p className="text-sm font-medium text-muted-foreground">Connection speed</p></div>
          <Button size="sm" variant="outline" className="h-7" disabled={busy} onClick={run}>{busy ? "Testing…" : tested ? "Test again" : "Test the connection"}</Button>
        </div>
        <div className="grid md:grid-cols-2 gap-x-8 gap-y-3 text-sm">
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">This device → server</p>
            <p>Internet tunnel: {tun === undefined ? (busy ? "…" : <span className="text-xs text-muted-foreground">not tested</span>) : tun == null ? <span className="text-red-600 font-semibold">unreachable</span> : <><strong className={tone(tun.typical)}>{fmt(tun.typical)}</strong> <span className="text-xs text-muted-foreground">typical · worst {fmt(tun.worst)}</span></>}</p>
            <p>Café network: {!LAN_BASE ? <span className="text-xs text-muted-foreground">not set up</span> : lan === undefined ? (busy ? "…" : <span className="text-xs text-muted-foreground">not tested</span>) : lan == null ? <span className="text-xs text-muted-foreground">not reachable from this device</span> : <><strong className={tone(lan.typical)}>{fmt(lan.typical)}</strong> <span className="text-xs text-muted-foreground">typical · worst {fmt(lan.worst)}</span></>}</p>
            {route.lanConfigured && <p className="text-xs text-muted-foreground">This device is using: {route.usingLan ? "the café network" : "the tunnel"}</p>}
          </div>
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Server itself</p>
            {srv ? (<>
              <p>Database: <strong className={tone(srv.dbMs * 4)}>{fmt(srv.dbMs)}</strong> <span className="text-xs text-muted-foreground">· order count {fmt(srv.ordersCountMs)}</span></p>
              <p>Server → itself: <strong>{fmt(srv.localMs)}</strong></p>
              <p>Server → internet → tunnel → server: <strong className={tone(srv.tunnelMs)}>{fmt(srv.tunnelMs)}</strong></p>
              {srv.latency && <p>Server calls, last 24 hours: {srv.latency.calls ? <>95% within <strong className={tone(srv.latency.p95Ms)}>{fmt(srv.latency.p95Ms)}</strong>, 99% within <strong className={tone(srv.latency.p99Ms)}>{fmt(srv.latency.p99Ms)}</strong> <span className="text-xs text-muted-foreground">· {srv.latency.calls.toLocaleString("en-IN")} calls{new Date(srv.latency.since).getTime() > Date.now() - 23.9 * 3600e3 ? ` since the restart at ${new Date(srv.latency.since).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}; the 5-second chime checks left out</span></> : <span className="text-xs text-muted-foreground">no calls yet</span>}</p>}
            </>) : <p className="text-xs text-muted-foreground">{busy ? "Measuring…" : tested ? "Not available" : "Not tested"}</p>}
          </div>
        </div>
        <p className="text-sm bg-muted/40 rounded px-3 py-2">{verdict}</p>
        {srv?.slow?.length > 0 && (
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">Slowest server calls since the last restart</p>
            <div className="overflow-x-auto"><table className="w-full text-xs">
              <tbody>
                {srv.slow.map((s: any) => (
                  <tr key={s.endpoint} className="border-t">
                    <td className="py-1 font-mono break-all">{s.endpoint}</td>
                    <td className="py-1 text-right whitespace-nowrap">avg <strong className={tone(s.avgMs)}>{s.avgMs} ms</strong></td>
                    <td className="py-1 text-right text-muted-foreground whitespace-nowrap">max {s.maxMs} ms</td>
                    <td className="py-1 text-right text-muted-foreground whitespace-nowrap">{s.calls} calls</td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
