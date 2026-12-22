// Build 20 (owner's brief 2026-12-22; migration 073): trimming waste when an ingredient is received.
// An ingredient may lose a share of what is bought before it can be used: 'percent' (e.g. 2% of the quantity) or 'per_piece'
// (e.g. 10 g a piece, times the pieces counted on the line). The bill keeps the billed quantity and amount (VAT, registers,
// payables unchanged); stock gets the usable quantity; the cost per unit is the amount / the usable quantity. The web shows the
// same sums live (artifacts/lhc-cafe/src/lib/purchaseWaste.ts; keep the two alike).
const round4 = (n: number) => Math.round(n * 10000) / 10000; // as purchaseRules.round4 (not imported: purchaseRules imports this file)

export type WasteItem = { name: string; unit: string; wasteMode?: string | null; wastePercent?: string | number | null; wastePerPiece?: string | number | null };
export type WasteResult = { wasteQty: number; usable: number; piecesCounted: number | null; words: string | null };

const q = (n: number) => String(round4(n));

// The waste of one line (quantity in the unit, as billed). Returns an error in plain words when it cannot be worked out.
export function wasteOf(item: WasteItem, quantity: number, piecesCounted: number | null | undefined, n: number): WasteResult | { error: string } {
  const mode = item.wasteMode ?? "none";
  if (mode === "percent") {
    const pct = Number(item.wastePercent);
    const wasteQty = round4(quantity * pct / 100);
    return { wasteQty, usable: round4(quantity - wasteQty), piecesCounted: null, words: `${q(quantity)} ${item.unit} received, ${q(wasteQty)} ${item.unit} trimming waste (${q(pct)}%)` };
  }
  if (mode === "per_piece") {
    const each = Number(item.wastePerPiece);
    if (piecesCounted == null) return { error: `Line ${n}: ${item.name} loses ${q(each)} ${item.unit} a piece when trimmed. Enter the pieces counted.` };
    if (!Number.isInteger(piecesCounted) || piecesCounted <= 0) return { error: `Line ${n}: the pieces counted must be a whole number above 0.` };
    const wasteQty = round4(piecesCounted * each);
    if (wasteQty >= quantity) return { error: `Line ${n}: ${piecesCounted} pieces x ${q(each)} ${item.unit} = ${q(wasteQty)} ${item.unit} of waste, which is not less than the ${q(quantity)} ${item.unit} bought. Check the pieces and the quantity.` };
    return { wasteQty, usable: round4(quantity - wasteQty), piecesCounted, words: `${q(quantity)} ${item.unit} received, ${q(wasteQty)} ${item.unit} trimming waste (${piecesCounted} x ${q(each)} ${item.unit})` };
  }
  return { wasteQty: 0, usable: quantity, piecesCounted: null, words: null };
}

// "Pieces counted" as typed on a line: a whole number, or absent
export function piecesOf(l: any, n: number): { piecesCounted: number | null } | { error: string } {
  if (l?.piecesCounted == null || l?.piecesCounted === "") return { piecesCounted: null };
  const p = Number(l.piecesCounted);
  if (!Number.isInteger(p) || p <= 0) return { error: `Line ${n}: the pieces counted must be a whole number above 0.` };
  return { piecesCounted: p };
}

// The ingredient form's waste fields. undefined = not sent (keep as it is).
export function parseWasteSetting(body: any): { wasteMode: string; wastePercent: string | null; wastePerPiece: string | null } | { error: string } | undefined {
  if (body?.wasteMode === undefined) return undefined;
  const mode = String(body.wasteMode);
  if (mode === "none") return { wasteMode: "none", wastePercent: null, wastePerPiece: null };
  if (mode === "percent") {
    const p = Number(body.wastePercent);
    if (!(p > 0 && p < 100)) return { error: "Enter the waste as a percent above 0 and below 100." };
    return { wasteMode: "percent", wastePercent: String(Math.round(p * 100) / 100), wastePerPiece: null };
  }
  if (mode === "per_piece") {
    const w = Number(body.wastePerPiece);
    if (!(w > 0)) return { error: "Enter the waste per piece above 0, in the ingredient's own unit." };
    return { wasteMode: "per_piece", wastePercent: null, wastePerPiece: String(round4(w)) };
  }
  return { error: "Choose how the waste is worked out: none, a percent or per piece." };
}

// For the ingredient list and the activity log
export function wasteSettingWords(i: WasteItem): string | null {
  if (i.wasteMode === "percent") return `${q(Number(i.wastePercent))}% when received`;
  if (i.wasteMode === "per_piece") return `${q(Number(i.wastePerPiece))} ${i.unit} a piece when received`;
  return null;
}
