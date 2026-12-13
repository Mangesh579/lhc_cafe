// Opening balances after confirmation (owner, 2026-12-13): the admin corrects them by reverse-and-repost. "Reopen to correct"
// reverses the opening entry on the ledger start date (a reason is required), puts the opening back to a draft so the usual
// editor (lines, customers, suppliers, stock values; supplier opening bills, whose days unlock while it is a draft) can change
// it, and the usual Confirm posts it again (a new revision). Refused once the start day is locked or its month closed.
// The caller writes the audit row after the commit (audit() runs outside the transaction).
import { sql } from "drizzle-orm";
import { ledgerSettings, reverseEntry, LedgerError } from "./ledger";
import { lockStatusOf } from "./periodLock";
import { bsLabel } from "./fiscal";
import type { Book } from "./books";

export async function reopenOpening(tx: any, book: Book, reasonRaw: unknown, user: string) {
  const reason = String(reasonRaw ?? "").trim().slice(0, 300);
  if (!reason) throw new LedgerError(400, "Say why the confirmed opening balances are reopened.");
  const s: any = await ledgerSettings(tx, book);
  if (s.openingStatus !== "confirmed" || !s.openingEntryId) throw new LedgerError(400, "The opening balances are not confirmed: change them directly.");
  const st = await lockStatusOf(s.startDate, tx, book);
  if (st.monthClosed) throw new LedgerError(400, `The month of the ledger start (${s.startDate}, ${bsLabel(s.startDate)}) is closed: the opening balances can no longer change. Correct them with a journal voucher.`);
  if (st.locked) throw new LedgerError(400, `The ledger start day (${s.startDate}, ${bsLabel(s.startDate)}) is locked: the opening balances can no longer change. Correct them with a journal voucher.`);
  const rev = await reverseEntry(tx, s.openingEntryId, s.startDate, `opening balances reopened to correct: ${reason}`, user, book);
  await tx.execute(sql`UPDATE ledger_settings SET opening_status = 'draft', opening_entry_id = NULL, opening_confirmed_by = NULL, opening_confirmed_at = NULL, updated_by = ${user}, updated_at = now() WHERE book = ${book}`);
  await tx.execute(sql`INSERT INTO opening_balance_log (book, action, details, changed_by) VALUES (${book}, 'reopened', ${`Reversed by ${rev.entryNo}: ${reason}`}, ${user})`);
  return { reversalNo: rev.entryNo, reason, startDate: s.startDate };
}
