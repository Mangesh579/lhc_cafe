// The Hotel page's sections and tabs (owner, 2026-12-13), pure so the API tests can check them per role: Front desk (Today,
// Rooms, Bookings, Housekeeping, Guests), Money (Cash & counter sales, Receivables, Commissions), Books (Accounts,
// Registers), Setup (Settings, Exchange rate). Each tab follows the same access areas as before; Bookings = the old Calendar
// and Reservations (Calendar | List), Guests = the old History and Guests (In house | Past stays | All guests).
export type TabKey = "today" | "rooms" | "bookings" | "housekeeping" | "guests" | "desk" | "receivables" | "commissions" | "accounts" | "registers" | "settings" | "fx";
export type Can = (area: string, level?: string) => boolean; // level: view, edit, or a page action (Build 15)
export const SECTIONS: { key: string; label: string; tabs: TabKey[] }[] = [
  { key: "front", label: "Front desk", tabs: ["today", "rooms", "bookings", "housekeeping", "guests"] },
  { key: "money", label: "Money", tabs: ["desk", "receivables", "commissions"] },
  { key: "books", label: "Books", tabs: ["accounts", "registers"] },
  { key: "setup", label: "Setup", tabs: ["settings", "fx"] },
];
export const TAB_LABEL: Record<TabKey, string> = { today: "Today", rooms: "Rooms", bookings: "Bookings", housekeeping: "Housekeeping", guests: "Guests", desk: "Cash & counter sales",
  receivables: "Receivables", commissions: "Commissions", accounts: "Accounts", registers: "Registers", settings: "Settings", fx: "Exchange rate" };
export const VIEW_LABEL: Record<string, string> = { calendar: "Calendar", list: "List", inhouse: "In house", past: "Past stays", all: "All guests" };
// old tab names (links and bookmarks from before 2026-12-13) → the merged tab and its view; a bare old "guests" is All guests
export const LEGACY_TAB: Record<string, [TabKey, string]> = { calendar: ["bookings", "calendar"], reservations: ["bookings", "list"], history: ["guests", "past"] };

export function hotelNav(role: string, can: Can) {
  const views: Partial<Record<TabKey, string[]>> = {
    bookings: can("hotel_desk") ? ["calendar", "list"] : [],
    guests: [...(can("hotel_desk") ? ["inhouse"] : []), ...(can("hotel_rooms") ? ["past"] : []), ...(can("hotel_desk") ? ["all"] : [])],
  };
  // Build 15: pressing Start, Done and Ready is the Housekeeping action (was a list of role names; same holders by default)
  const hk = can("housekeeping", "housekeeping_update");
  // Build 5 Part D: an IRD officer's read-only login sees the Registers tab only (the API allows nothing else of the hotel)
  const allowed = (t: TabKey): boolean => role === "housekeeping" ? t === "housekeeping" : role === "ird" ? t === "registers" : ({
    today: can("hotel_desk"), rooms: can("hotel_rooms"), bookings: !!views.bookings?.length, housekeeping: hk, guests: !!views.guests?.length,
    desk: can("hotel_money"), receivables: can("hotel_platform"), commissions: can("hotel_platform"), accounts: can("hotel_books"), registers: can("sulimha_registers"),
    settings: can("hotel_setup", "edit"), fx: can("usd_rate"),
  } as Record<TabKey, boolean>)[t];
  const sections = SECTIONS.map(s => ({ ...s, tabs: s.tabs.filter(allowed) })).filter(s => s.tabs.length);
  return { sections, tabs: sections.flatMap(s => s.tabs), views };
}

// Which tab and view an address asks for: an old tab name maps to its merged tab; no tab falls back to the remembered one
export function resolveTab(rawTab: string | null, rawView: string | null, remembered: { tab: string; view?: string | null } | null, nav: ReturnType<typeof hotelNav>) {
  const [askedTab, askedView] = rawTab && LEGACY_TAB[rawTab] ? LEGACY_TAB[rawTab] : rawTab === "guests" && !rawView ? ["guests", "all"] : [rawTab ?? remembered?.tab, rawView ?? (rawTab ? null : remembered?.view)];
  const tab: TabKey | undefined = askedTab && nav.tabs.includes(askedTab as TabKey) ? askedTab as TabKey : nav.tabs[0];
  const tabViews = (tab && nav.views[tab]) ?? [];
  const view = tabViews.length ? (askedView && tabViews.includes(askedView) ? askedView : tabViews[0]) : null;
  return { tab, view, tabViews };
}
