// Step 10 H1 (spec 4.11): the USD rate from Nepal Rastra Bank's free FOREX API (no key). The SELLING rate of a day converts USD
// to NPR (accountant, A6); a day with no rate (weekend, holiday, NRB unreachable) uses the latest earlier one, marked
// "carried from <date>". The job runs in the API process only (src/index.ts), never in tests.
import { db, fxRatesTable } from "@workspace/db";
import { and, eq, lte, gte, desc } from "drizzle-orm";
import { logger } from "./logger";
import { nepalDay } from "./ledgerData";
import { addDays } from "./hotel";

export const NRB_URL = "https://www.nrb.org.np/api/forex/v1/rates";
export type DayRate = { day: string; buy: number | null; sell: number };

// NRB's answer: data.payload[] = { date, rates: [{ currency: { iso3, unit }, buy, sell }] }. Rates are per `unit` of the
// currency; stored per 1 unit. Anything unexpected is skipped, never guessed.
export function parseNrb(json: any, iso3 = "USD"): DayRate[] {
  const days: any[] = json?.data?.payload ?? [];
  const out: DayRate[] = [];
  for (const d of Array.isArray(days) ? days : []) {
    const day = String(d?.date ?? "").slice(0, 10);
    const r = (d?.rates ?? []).find((x: any) => String(x?.currency?.iso3 ?? "").toUpperCase() === iso3);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !r) continue;
    const unit = Number(r.currency?.unit ?? 1) || 1;
    const sell = Number(r.sell) / unit, buy = Number(r.buy) / unit;
    if (!(sell > 0)) continue;
    out.push({ day, sell: Math.round(sell * 10000) / 10000, buy: buy > 0 ? Math.round(buy * 10000) / 10000 : null });
  }
  return out;
}

// The rate in force on a day from rows sorted by day (any order): that day's, or the latest earlier one (carried)
export function rateOn(rows: { day: string; sell: number | string }[], day: string): { sell: number; day: string; carriedFrom: string | null } | null {
  let best: { day: string; sell: number | string } | null = null;
  for (const r of rows) if (r.day <= day && (!best || r.day > best.day)) best = r;
  return best ? { sell: Number(best.sell), day, carriedFrom: best.day === day ? null : best.day } : null;
}
export const usdToNpr = (usd: number, sell: number) => Math.round(usd * sell * 100) / 100;

export async function storedRate(day: string, currency = "USD", ex: any = db) {
  const [r] = await ex.select().from(fxRatesTable).where(and(eq(fxRatesTable.currency, currency), lte(fxRatesTable.day, day))).orderBy(desc(fxRatesTable.day)).limit(1);
  return r ? rateOn([{ day: r.day, sell: r.sell }], day) : null;
}

// The network call, replaceable in tests (which never reach NRB: the default refuses under vitest)
export const fxDeps = {
  fetch: (url: string, init?: RequestInit): Promise<Response> =>
    process.env.VITEST ? Promise.reject(new Error("the network is off in tests")) : fetch(url, init),
};

// Fetches a range from NRB and stores the days it gives. A day already stored (NRB or manual) is left as it is.
export async function fetchNrb(from: string, to: string, ex: any = db): Promise<{ stored: string[]; error?: string }> {
  try {
    const url = `${NRB_URL}?page=1&per_page=40&from=${from}&to=${to}`;
    const r = await fxDeps.fetch(url, { signal: AbortSignal.timeout(15000), headers: { Accept: "application/json" } });
    if (!r.ok) return { stored: [], error: `NRB answered ${r.status}` };
    const rows = parseNrb(await r.json());
    const stored: string[] = [];
    for (const x of rows) {
      const ins = await ex.insert(fxRatesTable).values({ currency: "USD", day: x.day, buy: x.buy == null ? null : String(x.buy), sell: String(x.sell), source: "nrb" }).onConflictDoNothing().returning({ day: fxRatesTable.day });
      if (ins.length) stored.push(x.day);
    }
    return { stored };
  } catch (e: any) {
    return { stored: [], error: String(e?.message ?? e) };
  }
}

export async function recentRates(days = 30, ex: any = db) {
  const today = nepalDay(new Date());
  return ex.select().from(fxRatesTable).where(and(eq(fxRatesTable.currency, "USD"), gte(fxRatesTable.day, addDays(today, -days)))).orderBy(desc(fxRatesTable.day));
}

// At start-up: refill the last 7 days. Then every hour: until today's rate is stored, try again.
let timer: NodeJS.Timeout | null = null;
export function startFxJob() {
  if (timer || process.env.VITEST || process.env.NODE_ENV === "test" || process.env.FX_JOB === "off") return;
  const tick = async (refill: boolean) => {
    const today = nepalDay(new Date());
    const have = await storedRate(today).catch(() => null);
    if (!refill && have && !have.carriedFrom) return;
    const r = await fetchNrb(addDays(today, refill ? -7 : 0), today);
    if (r.error) logger.warn({ error: r.error }, "NRB rate fetch failed; will retry in an hour");
    else if (r.stored.length) logger.info({ days: r.stored }, "NRB USD rate stored");
  };
  void tick(true);
  timer = setInterval(() => void tick(false), 60 * 60 * 1000);
  timer.unref();
}
