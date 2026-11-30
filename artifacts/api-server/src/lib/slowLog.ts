// Speed (2026-11-30): how long each API route takes on the server, since the last restart, for the Speed card.
// In memory and per process: the API runs as one PM2 process, and a restart starting the counts again is fine.
type Stat = { count: number; total: number; max: number };
const stats = new Map<string, Stat>();
const MAX_KEYS = 500; // ids are folded into ":id", so this only guards against odd URLs

export function recordRequest(method: string, url: string, ms: number) {
  const path = url.split("?")[0].replace(/\/\d+(?=\/|$)/g, "/:id").replace(/\/\d{4}-\d{2}-\d{2}(?=\/|$)/g, "/:day");
  const key = `${method} ${path}`;
  let s = stats.get(key);
  if (!s) { if (stats.size >= MAX_KEYS) return; s = { count: 0, total: 0, max: 0 }; stats.set(key, s); }
  s.count++; s.total += ms; s.max = Math.max(s.max, ms);
}

export function slowestEndpoints(limit = 8) {
  return Array.from(stats.entries())
    .filter(([key, s]) => s.count >= 3 && !key.includes("/speed/"))
    .map(([endpoint, s]) => ({ endpoint, calls: s.count, avgMs: Math.round(s.total / s.count), maxMs: Math.round(s.max) }))
    .sort((a, b) => b.avgMs - a.avgMs)
    .slice(0, limit);
}
