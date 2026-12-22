// One look for a stay's status across the Hotel page (owner, 2026-12-13): the same words and the same colour on Today, the
// bookings list, the calendar, the guests lists and the Bills panel.
export type StatusKey = "booked" | "arriving" | "in_house" | "departing" | "checked_out" | "cancelled" | "no_show" | "unpaid" | "part_paid" | "paid" | "owed";
export const STATUS_LOOK: Record<StatusKey, { label: string; pill: string; bar: string }> = {
  booked: { label: "Booked", pill: "bg-teal-50 text-teal-800 border-teal-200", bar: "bg-solid-teal-600 text-white" },
  arriving: { label: "Arriving", pill: "bg-teal-100 text-teal-900 border-teal-300", bar: "bg-solid-teal-600 text-white" },
  in_house: { label: "In house", pill: "bg-blue-100 text-blue-900 border-blue-300", bar: "bg-solid-blue-600 text-white" },
  departing: { label: "Departing", pill: "bg-violet-100 text-violet-900 border-violet-300", bar: "bg-solid-violet-600 text-white" },
  checked_out: { label: "Checked out", pill: "bg-zinc-100 text-zinc-700 border-zinc-300", bar: "bg-zinc-300 text-zinc-800" },
  cancelled: { label: "Cancelled", pill: "bg-zinc-50 text-zinc-500 border-zinc-200 line-through", bar: "bg-zinc-200 text-zinc-600" },
  no_show: { label: "No-show", pill: "bg-zinc-50 text-zinc-500 border-zinc-200", bar: "bg-zinc-200 text-zinc-600" },
  unpaid: { label: "Unpaid", pill: "bg-red-100 text-red-800 border-red-300", bar: "bg-solid-red-600 text-white" },
  part_paid: { label: "Part paid", pill: "bg-orange-100 text-orange-900 border-orange-300", bar: "bg-solid-orange-500 text-white" },
  paid: { label: "Paid", pill: "bg-emerald-100 text-emerald-800 border-emerald-300", bar: "bg-solid-emerald-600 text-white" },
  owed: { label: "Owed by a payer", pill: "bg-sky-100 text-sky-800 border-sky-300", bar: "bg-solid-sky-600 text-white" },
};

// A booking's stay status on a day: confirmed is Arriving on its arrival day (or late), else Booked; in house is Departing on
// its departure day or after
export function stayStatus(r: { status: string; arrival?: string; departure?: string }, today: string): StatusKey {
  if (r.status === "checked_in") return r.departure && r.departure <= today ? "departing" : "in_house";
  if (r.status === "confirmed") return r.arrival && r.arrival <= today ? "arriving" : "booked";
  return (["checked_out", "cancelled", "no_show"].includes(r.status) ? r.status : "booked") as StatusKey;
}

// U8 (QA polish): School and Payroll statuses in the same look, their own words on the nearest colour
const WORK: Record<string, [StatusKey, string]> = {
  planned: ["booked", "Planned"], running: ["in_house", "Running"], finished: ["checked_out", "Finished"], cancelled: ["cancelled", "Cancelled"],
  admitted: ["in_house", "Admitted"], completed: ["checked_out", "Completed"], withdrawn: ["no_show", "Withdrawn"],
  draft: ["part_paid", "Draft"], approved: ["paid", "Approved"], no_payroll: ["checked_out", "No payroll"], active: ["in_house", "Active"], left: ["checked_out", "Left"],
};
export function WorkStatus({ status }: { status: string }) {
  const m = WORK[status];
  return <StatusPill s={m ? m[0] : "checked_out"} label={m ? m[1] : status} />;
}

export function StatusPill({ s, label }: { s: StatusKey; label?: string }) {
  const l = STATUS_LOOK[s];
  return <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${l.pill}`}>{label ?? l.label}</span>;
}
