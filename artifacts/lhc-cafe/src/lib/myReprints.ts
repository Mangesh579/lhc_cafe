// One's own reprint requests (reprint-approval), read once for every Reprint button on the screen and again when the 30 s poll
// says something changed (lib/ticketSignal.ts). A store of its own, so fifty buttons make one call.
import { useEffect, useSyncExternalStore } from "react";
import { useAccess } from "@/lib/access";
import { refreshTickets, useTicketSignal } from "@/lib/ticketSignal";
import type { DocType } from "@/lib/printDoc";

const API_BASE = import.meta.env.VITE_API_BASE ?? "";
export type ReprintStatus = "pending" | "approved" | "used" | "rejected" | "expired" | "cancelled";
export type ReprintRequest = { id: number; docType: DocType; docLabel: string; docId: number; docNo: string; reason: string; askedBy: string; askedRoleName: string; askedAt: string;
  status: ReprintStatus; decidedBy: string | null; decidedAt: string | null; note: string | null; validUntil: string | null; printsAllowed: number | null; prints: number; printedAt: string | null; own?: boolean };
type Mine = { requests: ReprintRequest[]; reasons: { code: string; label: string }[] };
type State = { mine: Mine | null; failed: boolean };

let state: State = { mine: null, failed: false }, loadedFor = "";
const listeners = new Set<() => void>();
const set = (s: State) => { state = s; listeners.forEach(l => l()); };

export async function reprintCall(path: string, method = "GET", body?: unknown) {
  const r = await fetch(`${API_BASE}/api/reprint-requests${path}`, { method, headers: { "Content-Type": "application/json", Authorization: `Bearer ${localStorage.getItem("lhc_token")}` }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw { status: r.status, error: d?.error ?? "That did not work. Try again." };
  return d;
}
export async function loadMyReprints() {
  try { set({ mine: await reprintCall("/mine"), failed: false }); } catch { set({ mine: state.mine, failed: true }); }
}
// after asking, cancelling, deciding or printing
export const reprintsChanged = async () => { refreshTickets(); await loadMyReprints(); };

// direct: reprints without asking. mayAsk: shows Request reprint (neither on an API from before this build, except the admin)
export function useMyReprints() {
  const { can } = useAccess();
  const direct = can("reprints", "reprint_direct"), mayAsk = !direct && can("reprints", "reprint_request");
  const last = useTicketSignal().reprints?.last;
  const key = `${localStorage.getItem("lhc_token")}:${last}`;
  useEffect(() => {
    if (!mayAsk || last === undefined || loadedFor === key) return;
    loadedFor = key; loadMyReprints();
  }, [mayAsk, last, key]);
  const { mine, failed } = useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => state);
  const openOn = (type: DocType, id: number) => mine?.requests.find(r => r.docType === type && r.docId === id
    && (r.status === "pending" || (r.status === "approved" && Date.parse(r.validUntil!) > Date.now())));
  return { direct, mayAsk, mine, failed, openOn };
}
