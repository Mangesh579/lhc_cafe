// Build 20 (migration 073): trimming waste when an ingredient is received, as the server works it out
// (api-server lib/purchaseWaste.ts; keep the two alike). The bill keeps the billed quantity; stock gets quantity - waste.
const r4 = (n: number) => Math.round(n * 10000) / 10000;

export type WasteItem = { name?: string; unit: string; wasteMode?: string | null; wastePercent?: string | number | null; wastePerPiece?: string | number | null };
export const hasWaste = (i: WasteItem | null | undefined) => i?.wasteMode === "percent" || i?.wasteMode === "per_piece";
export const perPiece = (i: WasteItem | null | undefined) => i?.wasteMode === "per_piece";

// null = no waste (or not worked out yet); { error } = per piece without a sensible pieces count
export function wasteOf(item: WasteItem, quantity: number, pieces: string | undefined): { wasteQty: number; usable: number; how: string } | { error: string } | null {
  if (!(quantity > 0)) return null;
  if (item.wasteMode === "percent") {
    const pct = Number(item.wastePercent), wasteQty = r4(quantity * pct / 100);
    return { wasteQty, usable: r4(quantity - wasteQty), how: `${pct}%` };
  }
  if (item.wasteMode === "per_piece") {
    const each = Number(item.wastePerPiece), p = Number(pieces);
    if (!pieces || !Number.isInteger(p) || p <= 0) return { error: `Enter the pieces counted (${item.name ?? "it"} loses ${each} ${item.unit} a piece).` };
    const wasteQty = r4(p * each);
    if (wasteQty >= quantity) return { error: `${p} pieces x ${each} ${item.unit} = ${wasteQty} ${item.unit}, not less than the ${quantity} ${item.unit} bought. Check the pieces and the quantity.` };
    return { wasteQty, usable: r4(quantity - wasteQty), how: `${p} pieces x ${each} ${item.unit}` };
  }
  return null;
}

// For the ingredient list: "2% when received", "10 g a piece when received"
export function wasteSettingWords(i: WasteItem): string | null {
  if (i.wasteMode === "percent") return `${Number(i.wastePercent)}% trimming waste when received`;
  if (i.wasteMode === "per_piece") return `${Number(i.wastePerPiece)} ${i.unit} a piece trimmed when received`;
  return null;
}
