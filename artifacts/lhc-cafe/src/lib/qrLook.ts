// The QR page's new look (owner, 2026-12-13), behind a safe switch. Without it the page is exactly as before.
//   QR_NEW_LOOK_DEFAULT = true   makes the new look the default for every guest
//   QR_NEW_LOOK_OFF = true       switches back: the old look for everyone, whatever the address says
// Until then only ?ui=new turns it on, and it is remembered for that browser tab's session (sessionStorage), so moving
// around the page keeps it. ?ui=old turns it off again for that tab.
export const QR_NEW_LOOK_DEFAULT = false;
export const QR_NEW_LOOK_OFF = false;
const KEY = "lhc_qr_ui";

// pure: the address's query, what this tab remembered, and the two constants → new look or not, and what to remember
export function qrLook(search: string, remembered: string | null, opts = { def: QR_NEW_LOOK_DEFAULT, off: QR_NEW_LOOK_OFF }): { useNew: boolean; remember: string | null } {
  if (opts.off) return { useNew: false, remember: null };
  const ui = new URLSearchParams(search).get("ui");
  if (ui === "new") return { useNew: true, remember: "new" };
  if (ui === "old") return { useNew: false, remember: "old" };
  if (remembered === "new") return { useNew: true, remember: "new" };
  if (remembered === "old") return { useNew: false, remember: "old" };
  return { useNew: opts.def, remember: null };
}

export function readQrLook(): boolean {
  let remembered: string | null = null;
  try { remembered = sessionStorage.getItem(KEY); } catch { /* private mode */ }
  const r = qrLook(typeof window === "undefined" ? "" : window.location.search, remembered);
  try { if (r.remember) sessionStorage.setItem(KEY, r.remember); else sessionStorage.removeItem(KEY); } catch { /* private mode */ }
  return r.useNew;
}
