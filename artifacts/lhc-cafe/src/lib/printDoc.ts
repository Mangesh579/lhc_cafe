// Printing a numbered document (reprint-approval, 2027-01-02): one place for the café bill and every hotel document, used by
// the bills panels, the Order Log and the Reprint requests page. The server numbers, logs and gates each copy.
import { printCafeReprint } from "@/lib/cafeReprint";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
const headers = () => ({ "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` });

// Opens a printed PDF in a new tab (the tab is opened first, so a popup blocker allows it)
export async function openPdf(path: string, body: unknown) {
  const w = window.open("", "_blank");
  try {
    const r = await fetch(`${API_BASE}/api${path}`, { method: "POST", headers: headers(), body: JSON.stringify(body) });
    if (!r.ok) { const d = await r.json().catch(() => null); throw { error: d?.error ?? "The print failed" }; }
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url;
    else { // the browser blocked the tab: download the PDF instead
      const a = document.createElement("a");
      a.href = url; a.download = (r.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/)?.[1]) ?? "Sulimha.pdf";
      document.body.appendChild(a); a.click(); a.remove();
    }
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) { w?.close(); throw e; }
}

export type DocType = "cafe_bill" | "invoice" | "credit_note" | "receipt" | "settlement" | "commission_payment" | "device_settlement";
const PATH: Record<Exclude<DocType, "cafe_bill">, string> = { invoice: "invoices", credit_note: "credit-notes", receipt: "payments",
  settlement: "platform-settlements", commission_payment: "commissions", device_settlement: "device-settlements" };

// reason: only for a login that reprints without approval. requestId: the same one on a retry gets the same copy again.
// A server's refusal is thrown as { error }; a lost connection as the browser's own TypeError.
// day: a café bill's Nepal day, for an API from before this build that does not send the bill back.
export async function printDoc(type: DocType, id: number, o: { reason: string | null; requestId: string; day?: string }) {
  if (type !== "cafe_bill") return openPdf(`/hotel/${PATH[type]}/${id}/print`, { reason: o.reason, requestId: o.requestId });
  const r = await fetch(`${API_BASE}/api/orders/${id}/print-log`, { method: "POST", headers: headers(), body: JSON.stringify({ ...(o.reason ? { billType: "pan", reason: o.reason } : {}), withBill: true, requestId: o.requestId }) });
  const log = await r.json().catch(() => null);
  if (!r.ok) throw { error: log?.error ?? "The print failed" };
  let bill = log?.bill;
  if (!bill && o.day) bill = (await fetch(`${API_BASE}/api/orders?date=${o.day}`, { headers: headers() }).then(x => x.ok ? x.json() : [])).find((x: any) => x.id === id);
  if (!bill) throw { error: "The café bill could not be loaded." };
  printCafeReprint(bill, log.copyNo, "pan");
}
