// Audit 2026-11-29: the order lines sent by the till (POST /orders) and by a QR phone (POST /public/order) are checked
// before any price is looked up. A negative quantity would take money off a bill, a fractional one crashes the integer
// column, and a non-list crashed the route.
export const MAX_LINES = 100, MAX_QTY = 100;

export function checkOrderItems(raw: unknown): { items: { menuItemId: number; quantity: number; notes?: string }[] } | { error: string } {
  if (!Array.isArray(raw) || raw.length === 0) return { error: "Order must have at least one item" };
  if (raw.length > MAX_LINES) return { error: `An order has at most ${MAX_LINES} lines.` };
  const items: { menuItemId: number; quantity: number; notes?: string }[] = [];
  for (const r of raw as any[]) {
    const menuItemId = Number(r?.menuItemId), quantity = Number(r?.quantity);
    if (!Number.isInteger(menuItemId) || menuItemId <= 0) return { error: "Each item needs a menu item." };
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QTY) return { error: `Each quantity is a whole number from 1 to ${MAX_QTY}.` };
    const notes = r?.notes == null ? undefined : String(r.notes).trim().slice(0, 200) || undefined;
    items.push({ menuItemId, quantity, notes });
  }
  return { items };
}
