// Build 18 (owner's brief 2026-12-21; migration 071): buying packs and the unit-mismatch check on a purchase line, shared by the
// purchase bill form and the cash voucher form (both also send bills for approval). An ingredient with a pack is entered in packs
// by default ("Quantity (packets)", "Rate per packet"); "Enter in pcs instead" switches the line to the ingredient's unit. The
// server converts nothing: it checks that quantity = packs x pack size and refuses a mismatch. The price check mirrors the
// server's (api-server lib/purchasePacks.ts): 2x the last cost or more, or half or less, stops the line until it is ticked.
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export const PRICE_CHECK_FACTOR = 2; // the same named limit as the server's
export type PackState = { inPcs: boolean; packRate: string; priceOk: boolean; serverFlag?: string | null };
export const packDefaults: PackState = { inPcs: false, packRate: "", priceOk: false, serverFlag: null };

const n = (v: unknown) => (v == null || v === "" ? null : Number(v));
const r2 = (x: number) => Math.round(x * 100) / 100, r4 = (x: number) => Math.round(x * 10000) / 10000;
const plural = (w: string, q: number) => (q === 1 ? w : /(s|x|z|ch|sh)$/i.test(w) ? `${w}es` : `${w}s`);
const rsText = (x: number) => `Rs ${x.toLocaleString("en-IN", Number.isInteger(r2(x)) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const packWords = (packQty: number, size: number, name: string, unit: string) => `${packQty} ${plural(name, packQty)} x ${size} ${unit}`;
export const packOf = (item: any) => (item?.packName && n(item?.packSize) ? { name: String(item.packName), size: Number(item.packSize) } : null);
export const usesPacks = (item: any, s: PackState) => !!packOf(item) && !s.inPcs;

// What is sent: in packs, quantity = packs x size and amount = packs x rate per pack (packQty kept for the server's check)
export function lineToSend(item: any, s: PackState, quantity: string, amount: string): { quantity: number; amount: number; packQty?: number; priceConfirmed?: boolean } {
  const pk = packOf(item);
  const base = usesPacks(item, s) && pk
    ? { quantity: r4((parseFloat(quantity) || 0) * pk.size), amount: r2((parseFloat(quantity) || 0) * (parseFloat(s.packRate) || 0)), packQty: parseFloat(quantity) || 0 }
    : { quantity: parseFloat(quantity), amount: parseFloat(amount) };
  return s.priceOk ? { ...base, priceConfirmed: true } : base;
}

// The last known cost per unit (a role that does not see costs gets none from the server: then only the server's answer stops it)
function lastCost(item: any): number | null {
  const c = n(item?.costPerUnit);
  if (c != null && c > 0) return c;
  const p = n(item?.lastPurchasePrice), q = n(item?.lastPurchaseQty);
  return p != null && q != null && p > 0 && q > 0 ? p / q : null;
}
export function priceMessage(item: any, unitCost: number): string | null {
  const last = lastCost(item);
  if (last == null || !(unitCost > 0)) return null;
  const ratio = unitCost / last, higher = ratio >= PRICE_CHECK_FACTOR;
  if (!higher && ratio > 1 / PRICE_CHECK_FACTOR) return null;
  const times = Math.round((higher ? ratio : 1 / ratio) * 10) / 10, pack = packOf(item)?.name ? plural(packOf(item)!.name, 2) : "packs", unit = item.unit;
  return `${rsText(unitCost)} per ${unit} is ${higher ? `${times} times` : `${times} times lower than`} the last cost of ${rsText(last)}. ${higher ? `Did you type ${pack} instead of ${unit}?` : `Did you type ${unit} as ${pack}, or the price of one ${unit} for all of them?`}`;
}

// A line the check stops and nobody has ticked yet (save stays disabled)
export function lineStopped(item: any, s: PackState, quantity: string, amount: string, extraCost = 0): boolean {
  if (!item || s.priceOk) return false;
  if (s.serverFlag) return true;
  const v = lineToSend(item, s, quantity, amount);
  return v.quantity > 0 && !!priceMessage(item, (v.amount + extraCost) / v.quantity);
}

// The server's 400 with priceCheck: mark those lines (index among the lines that were sent)
export function applyServerFlags<T extends { inventoryItemId: string; pack: PackState }>(lines: T[], body: any): T[] | null {
  if (!Array.isArray(body?.priceCheck)) return null;
  const sent = lines.map((l, i) => (l.inventoryItemId ? i : -1)).filter(i => i >= 0);
  const byIndex = new Map<number, string>(body.priceCheck.map((f: any) => [sent[f.line - 1], String(f.message).replace(/^Line \d+, [^:]+: /, "")]));
  return lines.map((l, i) => (byIndex.has(i) ? { ...l, pack: { ...l.pack, serverFlag: byIndex.get(i)!, priceOk: false } } : l));
}

// The quantity and price inputs of one line, in packs or in the unit
export function PackInputs({ item, s, quantity, amount, onChange, idPrefix, showLabels = true }: {
  item: any; s: PackState; quantity: string; amount: string; idPrefix: string; showLabels?: boolean;
  onChange: (p: { quantity?: string; amount?: string; pack?: PackState }) => void;
}) {
  const pk = packOf(item), inPacks = usesPacks(item, s);
  const reset = (p: Partial<PackState>) => onChange({ pack: { ...s, ...p, serverFlag: null, priceOk: false }, quantity: "", amount: "" });
  return <>
    <div className="space-y-1">
      {showLabels && <Label htmlFor={`${idPrefix}-q`} className="text-xs">Quantity{item ? ` (${inPacks ? plural(pk!.name, 2) : item.unit})` : ""}</Label>}
      <Input id={`${idPrefix}-q`} inputMode="decimal" aria-label={`Quantity${item ? ` in ${inPacks ? plural(pk!.name, 2) : item.unit}` : ""}`} value={quantity}
        onChange={e => onChange({ quantity: e.target.value, pack: { ...s, serverFlag: null, priceOk: false } })} />
      {pk && <button type="button" className="text-[11px] underline text-muted-foreground" onClick={() => reset({ inPcs: !s.inPcs })}>
        {inPacks ? `Enter in ${item.unit} instead` : `Enter in ${plural(pk.name, 2)}`}</button>}
    </div>
    <div className="space-y-1">
      {showLabels && <Label htmlFor={`${idPrefix}-a`} className="text-xs">{inPacks ? `Rate per ${pk!.name} (Rs.)` : "Amount (Rs.)"}</Label>}
      <Input id={`${idPrefix}-a`} inputMode="decimal" aria-label={inPacks ? `Rate per ${pk!.name}` : "Amount"} value={inPacks ? s.packRate : amount}
        onChange={e => inPacks ? onChange({ pack: { ...s, packRate: e.target.value, serverFlag: null, priceOk: false } }) : onChange({ amount: e.target.value, pack: { ...s, serverFlag: null, priceOk: false } })} />
    </div>
  </>;
}

// The live line ("3 packets x 4 pcs = 12 pcs added to stock, Rs 37.50 per pcs") and the price check with its tick
export function PackLineNote({ item, s, quantity, amount, extraCost = 0, onChange }: { item: any; s: PackState; quantity: string; amount: string; extraCost?: number; onChange: (p: PackState) => void }) {
  if (!item) return null;
  const v = lineToSend(item, s, quantity, amount), pk = packOf(item), inPacks = usesPacks(item, s);
  if (!(v.quantity > 0) || !(v.amount > 0)) return null;
  const unitCost = (v.amount + extraCost) / v.quantity;
  const msg = s.serverFlag ?? priceMessage(item, unitCost);
  const q = parseFloat(quantity) || 0;
  return <div className="col-span-full space-y-1 text-xs">
    <p className="text-muted-foreground tabular-nums">
      {inPacks && pk ? `${q} ${plural(pk.name, q)} x ${pk.size} ${item.unit} = ${v.quantity} ${item.unit} added to stock, ${rsText(v.amount / v.quantity)} per ${item.unit} (${rsText(v.amount)} in all)`
        : `${v.quantity} ${item.unit} added to stock, ${rsText(v.amount / v.quantity)} per ${item.unit}`}
    </p>
    {msg && <div role="alert" className={`rounded-md border px-2 py-1.5 ${s.priceOk ? "border-muted bg-muted/30" : "border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/30 dark:text-amber-200"}`}>
      <p>{msg}</p>
      <label className="mt-1 flex items-center gap-2 font-medium"><input type="checkbox" checked={s.priceOk} onChange={e => onChange({ ...s, priceOk: e.target.checked })} />Yes, this price is correct</label>
    </div>}
  </div>;
}
