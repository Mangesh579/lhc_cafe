// Build 18 (owner's brief 2026-12-21; migration 071): buying packs and the unit-mismatch check on purchase lines.
// An ingredient has one unit (inventory_items.unit). It may have the pack it is usually bought in (pack_name, pack_size):
// a line typed as 3 packets of 4 pcs is stored as quantity 12 pcs (pack_qty 3 kept for display). Every purchase line, with or
// without a pack, is checked against the last known cost per unit: at PRICE_CHECK_FACTOR times or more, or at 1/factor or less,
// it is refused until the line is confirmed ("Yes, this price is correct"). The web shows the same check (lib/purchasePacks.ts).
import { round4 } from "./purchaseRules";
import { seesCosts, STOCK_AREAS } from "./access";

export const PRICE_CHECK_FACTOR = 2;

type ItemLike = { name: string; unit: string; packName?: string | null; packSize?: string | number | null;
  costPerUnit?: string | number | null; lastPurchasePrice?: string | number | null; lastPurchaseQty?: string | number | null };
export type PackedLine = { inventoryItemId: number; quantity: number; packQty?: number | null; priceConfirmed?: boolean };
export type PriceFlag = { line: number; inventoryItemId: number; name: string; unit: string; unitCost: number; lastCost: number; times: number; higher: boolean; message: string; plainMessage: string };

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
export const plural = (word: string, n: number) => (n === 1 ? word : /(s|x|z|ch|sh)$/i.test(word) ? `${word}es` : `${word}s`);
const qtyText = (n: number) => String(Math.round(n * 10000) / 10000);
export const rsText = (n: number) => `Rs ${n.toLocaleString("en-IN", Number.isInteger(Math.round(n * 100) / 100) ? { maximumFractionDigits: 0 } : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// "3 packets x 4 pcs"
export const packWords = (packQty: number, packSize: number, packName: string, unit: string) => `${qtyText(packQty)} ${plural(packName, packQty)} x ${qtyText(packSize)} ${unit}`;

// The last known cost per unit: the cost per unit, else the last purchase's price per unit; null when there is none
export function lastCostOf(item: ItemLike): number | null {
  const c = num(item.costPerUnit);
  if (c != null && c > 0) return c;
  const p = num(item.lastPurchasePrice), q = num(item.lastPurchaseQty);
  return p != null && q != null && p > 0 && q > 0 ? p / q : null;
}

// A pack line must convert exactly: quantity = pack_qty x the ingredient's pack size (rounded as quantities are)
export function packError(item: ItemLike, line: PackedLine, n: number): string | null {
  if (line.packQty == null) return null;
  const size = num(item.packSize);
  if (!item.packName || !size) return `Line ${n}: ${item.name} has no buying pack. Enter the quantity in ${item.unit}.`;
  const want = round4(line.packQty * size);
  if (Math.abs(want - line.quantity) > 0.00005) return `Line ${n}: ${qtyText(line.packQty)} ${plural(item.packName, line.packQty)} of ${qtyText(size)} ${item.unit} is ${qtyText(want)} ${item.unit}, not ${qtyText(line.quantity)}. Enter it again.`;
  return null;
}

export function priceFlag(item: ItemLike & { id?: number }, line: PackedLine, cost: number, n: number): PriceFlag | null {
  const last = lastCostOf(item);
  if (last == null || !(line.quantity > 0)) return null;
  const unitCost = cost / line.quantity, ratio = unitCost / last;
  const higher = ratio >= PRICE_CHECK_FACTOR;
  if (!higher && ratio > 1 / PRICE_CHECK_FACTOR) return null;
  const times = Math.round((higher ? ratio : 1 / ratio) * 10) / 10;
  const pack = item.packName ? plural(item.packName, 2) : "packs";
  const unit = item.unit;
  const question = higher ? `Did you type ${pack} instead of ${unit}?` : `Did you type ${unit} as ${pack}, or the price of one ${unit} for all of them?`;
  const how = higher ? `${times} times the last cost` : `${times} times lower than the last cost`;
  return { line: n, inventoryItemId: line.inventoryItemId, name: item.name, unit, unitCost: round4(unitCost), lastCost: round4(last), times, higher,
    message: `Line ${n}, ${item.name}: ${rsText(unitCost)} per ${unit} is ${how} of ${rsText(last)}. ${question}`,
    plainMessage: `Line ${n}, ${item.name}: ${rsText(unitCost)} per ${unit} is ${higher ? `${PRICE_CHECK_FACTOR} times the last cost or more` : `half the last cost or less`}. ${question}` };
}

export const priceRefusal = (flags: PriceFlag[]) =>
  `${flags.map(f => f.message).join(" ")} Check the line${flags.length === 1 ? "" : "s"}, then tick "Yes, this price is correct".`;
// For the activity log: what the person confirmed
export const confirmedWords = (flags: PriceFlag[]) =>
  flags.length ? `; unusual price${flags.length === 1 ? "" : "s"} confirmed: ${flags.map(f => `${f.name} ${rsText(f.unitCost)} per ${f.unit} (last cost ${rsText(f.lastCost)})`).join(", ")}` : "";

// The 400 body: a role that may not see costs gets the messages without the last cost
export function priceCheckBody(flags: PriceFlag[], seesCost: boolean) {
  const out = flags.map(f => seesCost ? f : { line: f.line, inventoryItemId: f.inventoryItemId, name: f.name, unit: f.unit, unitCost: f.unitCost, higher: f.higher, message: f.plainMessage });
  return { error: `${out.map(f => f.message).join(" ")} Check the line${out.length === 1 ? "" : "s"}, then tick "Yes, this price is correct".`, priceCheck: out };
}

// A PurchaseError as the route answers it (the priceCheck lines, without the last cost for a role that may not see costs)
export const purchaseErrorJson = (e: { message: string; extra?: Record<string, unknown> }, req: { user?: { role: string } }) =>
  Array.isArray(e.extra?.priceCheck) ? priceCheckBody(e.extra.priceCheck as PriceFlag[], seesCosts(req as any, STOCK_AREAS)) : { error: e.message };
