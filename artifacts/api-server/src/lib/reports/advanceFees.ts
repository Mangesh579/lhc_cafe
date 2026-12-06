// Step 6b: Advance course fees (2350) as at a day: each admission with the fee billed (before VAT), earned to date (as
// the ledger should show it: up to the latest earning day), still to earn, the days given, and the check against the
// 2350 balance in the ledger. Read-only.
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { earningRows, earnedFor, daysGiven, lastEarningDay } from "../feeEarning";
import { ledgerSettings } from "../ledger";
import { postedInfo } from "./periods";
import { paisa } from "../reportFormat";
import { bsLabel } from "../fiscal";
import { LHC } from "../books"; // H2b slice 1: LHC's figures only

const rows = async (q: SQL): Promise<any[]> => ((await db.execute(q)) as any).rows;
const num = (v: unknown) => parseFloat(String(v ?? 0)) || 0;

export async function advanceCourseFees(at: string) {
  const s: any = await ledgerSettings(db);
  const R = await lastEarningDay(at);
  const earnedTo = R && R >= s.startDate ? R : null;
  const list = (await earningRows(at)).map(r => {
    const earned = earnedTo && r.invoiceDate <= earnedTo ? earnedFor(r, earnedTo) : 0;
    const d = daysGiven(r.start, r.end, at);
    const credited = paisa(r.notes.reduce((t, n) => t + n.fee, 0)), credited2350 = paisa(r.notes.reduce((t, n) => t + n.part2350, 0));
    return { ...r, daysGiven: d.given, days: d.total, billed: r.net, credited, earned, toEarn: paisa(Math.max(0, r.net - credited2350 - earned)) };
  });
  const totals = { billed: paisa(list.reduce((t, r) => t + r.billed, 0)), credited: paisa(list.reduce((t, r) => t + r.credited, 0)), earned: paisa(list.reduce((t, r) => t + r.earned, 0)), toEarn: paisa(list.reduce((t, r) => t + r.toEarn, 0)) };
  const [g] = await rows(sql`SELECT COALESCE(sum(jl.credit - jl.debit), 0) AS n FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id WHERE je.book = ${LHC} AND jl.account_code = '2350' AND je.entry_date <= ${at}`);
  const ledger = paisa(num(g?.n));
  const posted = await postedInfo(at, at);
  return {
    at, atBs: bsLabel(at), lastEarningDay: earnedTo, lastEarningDayBs: earnedTo ? bsLabel(earnedTo) : null, posted, list, totals,
    check: { ledger, expected: totals.toEarn, agrees: Math.abs(ledger - totals.toEarn) < 0.005,
      note: posted.postedUpTo && posted.postedUpTo >= at ? "The 2350 balance against the fees billed less earned" : "Days not posted yet are not in the ledger: the check agrees once they are posted" },
  };
}
