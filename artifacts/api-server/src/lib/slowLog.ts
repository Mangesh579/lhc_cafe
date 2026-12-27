// Speed (2026-11-30): how long each API route takes on the server, since the last restart, for the Speed card.
// In memory and per process: the API runs as one PM2 process, and a restart starting the counts again is fine.
type Stat = { count: number; total: number; max: number };
const stats = new Map<string, Stat>();
const MAX_KEYS = 500; // ids are folded into ":id", so this only guards against odd URLs

// security-speed-audit: every call's time for the last 24 hours, for the Speed card's p95 / p99. A ring of two typed arrays
// (about 5 MB at the cap); the 5-second chime checks are left out: they are most of the calls and would hide what staff feel.
const DAY_MS = 24 * 3600 * 1000, CAP = 300_000;
const ringAt = new Float64Array(CAP), ringMs = new Float32Array(CAP);
let ringNext = 0, ringSize = 0;
const startedAt = Date.now();
const isPoll = (path: string) => /(^|\/)(live-signal|orders-signal|table-requests|signal)$/.test(path) || path.includes("/speed/");

export function latencyPercentiles(now = Date.now()) {
  const cut = now - DAY_MS, ms: number[] = [];
  for (let i = 0; i < ringSize; i++) if (ringAt[i] >= cut) ms.push(ringMs[i]);
  ms.sort((a, b) => a - b);
  const at = (p: number) => ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.ceil(p * ms.length) - 1)]) : null; // nearest rank
  return { calls: ms.length, p95Ms: at(0.95), p99Ms: at(0.99), since: new Date(Math.max(cut, startedAt)).toISOString() };
}

export function recordRequest(method: string, url: string, ms: number, now = Date.now()) {
  const path = url.split("?")[0].replace(/\/\d+(?=\/|$)/g, "/:id").replace(/\/\d{4}-\d{2}-\d{2}(?=\/|$)/g, "/:day");
  if (!isPoll(path)) { ringAt[ringNext] = now; ringMs[ringNext] = ms; ringNext = (ringNext + 1) % CAP; ringSize = Math.min(ringSize + 1, CAP); }
  const key = `${method} ${path}`;
  let s = stats.get(key);
  if (!s) { if (stats.size >= MAX_KEYS) return; s = { count: 0, total: 0, max: 0 }; stats.set(key, s); }
  s.count++; s.total += ms; s.max = Math.max(s.max, ms);
}

export const __resetSlowLogForTests = () => { stats.clear(); ringNext = 0; ringSize = 0; };

export function slowestEndpoints(limit = 8) {
  return Array.from(stats.entries())
    .filter(([key, s]) => s.count >= 3 && !key.includes("/speed/"))
    .map(([endpoint, s]) => ({ endpoint, calls: s.count, avgMs: Math.round(s.total / s.count), maxMs: Math.round(s.max) }))
    .sort((a, b) => b.avgMs - a.avgMs)
    .slice(0, limit);
}
