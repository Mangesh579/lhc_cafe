// bill-corrections (owner, 2026-12-25): on a saved purchase bill or cash voucher, "Correct bill" (the page action "Correct
// purchase bills", the admin by default) and "Add missing items", and the bill's history: every correction and addition with
// who, when and why, the bill as it was and as it became. The forms are the entry page in its correct / add mode.
import { useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Why } from "@/components/ui/why";
import { rs } from "@/lib/payments";

const when = (t: string) => { try { return new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Kathmandu", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); } catch { return t; } };
const linesText = (s: any) => (s?.lines ?? []).map((l: any) => `${l.quantity} ${l.unit} ${l.itemName} ${rs(l.lineTotal)}`).join(", ");

export function BillHistory({ bill, onOpen }: { bill: any; onOpen?: (id: number) => void }) {
  const history: any[] = bill?.history ?? [], additions: any[] = bill?.additions ?? [];
  if (!history.length && !additions.length && !bill?.parentBill) return null;
  return (
    <div className="border rounded p-2 text-xs space-y-2">
      {bill.parentBill && <p>Items added later to {onOpen ? <button type="button" className="underline text-primary-text" onClick={() => onOpen(bill.parentBill.id)}>{bill.parentBill.pjNumber}</button> : bill.parentBill.pjNumber} (same bill number).</p>}
      {additions.length > 0 && <div className="space-y-1">
        <p className="font-semibold uppercase tracking-wider text-muted-foreground">Added later</p>
        {additions.map(a => <div key={a.id} className={`flex flex-wrap items-center gap-2 ${a.status === "void" ? "opacity-50" : ""}`}>
          <span className="flex-1 min-w-[12rem]">{a.pjNumber} · dated {a.billDate} · {rs(a.total)} · by {a.createdBy}{a.status === "void" ? " (void)" : ""}</span>
          {onOpen && <button type="button" className="underline text-primary-text min-h-[40px] sm:min-h-0" onClick={() => onOpen(a.id)}>Open</button>}
        </div>)}
        <p className="text-muted-foreground">Bill total with what was added: <strong>{rs(bill.enteredTotal ?? bill.total)}</strong></p>
      </div>}
      {history.length > 0 && <div className="space-y-1">
        <p className="font-semibold uppercase tracking-wider text-muted-foreground">History</p>
        <ul className="space-y-1.5">{history.map(h => <li key={h.id} className="border-l-2 pl-2">
          <p><strong>{h.kind === "correction" ? "Corrected" : "Items added"}</strong> by {h.madeBy}, {when(h.madeAt)}. Why: {h.reason}</p>
          {h.kind === "correction"
            ? <><p className="text-muted-foreground">{h.note}</p>
                <details><summary className="cursor-pointer text-muted-foreground">Before and after</summary>
                  <p>Before: {h.before?.supplierName}, bill {h.before?.billNumber}, {h.before?.billDate}: {linesText(h.before)} · total {rs(h.before?.total)}</p>
                  <p>After: {h.after?.supplierName}, bill {h.after?.billNumber}, {h.after?.billDate}: {linesText(h.after)} · total {rs(h.after?.total)}</p>
                </details></>
            : <p className="text-muted-foreground">{linesText(h.after)} · paper total {rs(h.paperTotal)}{h.note ? `. ${h.note}` : ""}</p>}
        </li>)}</ul>
      </div>}
    </div>
  );
}

// The two buttons, for the dialog's footer. Correct is shown to a role that holds the action; when the bill cannot be corrected
// directly the reason and what to do instead are shown next to it.
export function BillCorrectionButtons({ bill, canAdd }: { bill: any; canAdd: boolean }) {
  const [, setLocation] = useLocation();
  if (!bill || bill.status !== "active" || (bill.kind !== "purchase" && bill.kind !== "cash_voucher")) return null;
  const addable = canAdd && !bill.parentBillId && !!bill.addsOn;
  return (
    <div className="flex flex-col items-stretch sm:items-end gap-1 basis-full">
      {bill.canCorrect && bill.correctBlocked && <Why className="text-left sm:text-right" text={bill.correctBlocked} />}
      <div className="flex flex-wrap gap-2 justify-end">
        {bill.canCorrect && <Button variant="outline" disabled={!!bill.correctBlocked} onClick={() => setLocation(`/purchases/new?correct=${bill.id}`)}>Correct {bill.kind === "cash_voucher" ? "voucher" : "bill"}</Button>}
        {addable && <Button variant="outline" onClick={() => setLocation(`/purchases/new?add=${bill.id}`)}>Add missing items</Button>}
      </div>
    </div>
  );
}
