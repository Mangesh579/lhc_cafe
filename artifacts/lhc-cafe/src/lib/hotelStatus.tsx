// Step 10 H1: a room's housekeeping status, as a coloured label (Hotel page and the Rooms view)
export const STATUS: Record<string, { label: string; cls: string }> = {
  ready: { label: "Ready", cls: "bg-green-100 text-green-800 border-green-200" },
  occupied: { label: "Occupied", cls: "bg-blue-100 text-blue-800 border-blue-200" },
  dirty: { label: "Dirty", cls: "bg-red-100 text-red-800 border-red-200" },
  cleaning: { label: "Cleaning", cls: "bg-amber-100 text-amber-800 border-amber-200" },
  cleaned: { label: "Cleaned", cls: "bg-lime-100 text-lime-800 border-lime-200" },
  out_of_order: { label: "Out of order", cls: "bg-zinc-200 text-zinc-700 border-zinc-300" },
};
export function StatusBadge({ s }: { s: string }) {
  return <span className={`inline-block rounded border px-1.5 py-0.5 text-xs font-medium ${STATUS[s]?.cls ?? ""}`}>{STATUS[s]?.label ?? s}</span>;
}
