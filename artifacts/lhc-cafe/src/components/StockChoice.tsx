// Build 19 (owner, 2026-12-22): a purchase dated before today (Nepal day) asks whether it adds to current stock or is only an old
// bill recorded because the stock was already counted. No default: staff pick one. Dated today it always adds to stock and the
// question is not shown. The server enforces the same (lib/purchaseRules.ts stockChoiceOf).

export type StockChoiceValue = "" | "add" | "record";
export const ADD_WORDS = "Add to current stock";
export const RECORD_WORDS = "Only record this old bill (stock was already counted)";

// the body field: sent only for a backdated purchase
export const stockChoiceBody = (backdated: boolean, v: StockChoiceValue) => backdated && v ? { addsToStock: v === "add" } : {};

// does this role approve every department on these lines (else adding to stock waits for approval)
export function approvesDepts(can: (area: string, level?: any) => boolean, departments: string[]) {
  return [...new Set(departments.map(d => d === "kitchen" ? "stock_kitchen" : "stock_drinks"))].every(a => can(a, "purchase_approve"));
}

export function StockChoice({ value, onChange, idPrefix, needsApproval }: { value: StockChoiceValue; onChange: (v: StockChoiceValue) => void; idPrefix: string; needsApproval: boolean }) {
  const opt = (v: "add" | "record", title: string, hint: string) => (
    <label htmlFor={`${idPrefix}-${v}`} className="flex items-start gap-2 min-h-10 cursor-pointer py-1">
      <input id={`${idPrefix}-${v}`} type="radio" name={`${idPrefix}-stock`} className="mt-1 h-4 w-4" checked={value === v} onChange={() => onChange(v)} />
      <span><span className="font-medium">{title}</span><span className="block text-sm text-muted-foreground">{hint}</span></span>
    </label>
  );
  return (
    <fieldset className="md:col-span-3 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 px-3 py-2">
      <legend className="float-left w-full pb-1 text-sm font-semibold">This is dated before today. Does it add to the stock? *</legend>
      <div className="clear-left" />
      {opt("add", ADD_WORDS, needsApproval ? "The stock is added when the admin, the accountant or a supervisor approves it." : "The stock and the cost per unit are updated now.")}
      {opt("record", RECORD_WORDS, "Records what the accounts need (what is owed or paid, the expense, VAT). The stock, the cost per unit and the Stock Log do not change.")}
      {!value && <p className="text-sm text-amber-900 dark:text-amber-200">Choose one to save.</p>}
    </fieldset>
  );
}

// "Adds 3 items to stock" / "Recorded only, stock not changed": the approval list, the bill view and the Purchases list
export function StockLabel({ addsToStock, items }: { addsToStock: boolean | undefined; items: number }) {
  return addsToStock === false
    ? <span className="rounded px-2 py-0.5 text-xs font-medium bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-100">Recorded only, stock not changed</span>
    : <span className="rounded px-2 py-0.5 text-xs font-medium bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100">Adds {items} {items === 1 ? "item" : "items"} to stock</span>;
}
