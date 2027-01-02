// help-tickets: the latest question counts (contexts/notifications.tsx polls and writes them), read by the top bar's Ask admin,
// the Dashboard card and the Questions page. A store of its own, so a page reading it does not import the till's chime poll.
import { useSyncExternalStore } from "react";

export type TicketSignal = { answered: number; open: number | null; lastOpenId: number | null;
  // reprint-approval (absent on an older API): what changed on my own requests, and what waits for an approver (null: not one)
  reprints?: { last: number; ready: number; rejected: number; waiting: number | null; lastAsked: number | null } };
export const NO_TICKETS: TicketSignal = { answered: 0, open: null, lastOpenId: null };
let current = NO_TICKETS;
let refresh: () => void = () => {};
const listeners = new Set<() => void>();
export function setTicketSignal(s: TicketSignal) { current = s; listeners.forEach(l => l()); }
export function setTicketRefresh(f: () => void) { refresh = f; }
export const refreshTickets = () => refresh();
export function useTicketSignal(): TicketSignal {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l); }; }, () => current);
}
