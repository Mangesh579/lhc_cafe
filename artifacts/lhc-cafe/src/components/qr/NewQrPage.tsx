// The QR page's new look (owner, 2026-12-13), shown only at ?ui=new (lib/qrLook.ts). Presentation only: every action calls
// the page's own handlers (ordering, requests, loyalty, events), so the logic, the API and the data are the same as the old
// look. Heritage kept: dark, brass gold, serif headings, a quiet Newari lattice. Readable in a dim café: body text 14px+ at
// full contrast, labels 12px+, tap targets 44px+. Every guest-facing word is in lib/qrStrings.ts.
import { useState, useEffect, type ReactNode } from "react";
import { Plus, Minus, Search, X, UtensilsCrossed, Clock, Gift, PartyPopper, Bell, ReceiptText, Lock, CheckCircle2, ChevronUp, ChevronLeft, ChevronRight, ChevronDown, Play, Coffee } from "lucide-react";
import { QR_TEXT as T, eventStepsOr } from "@/lib/qrStrings";

const BG = "#0F0805", SURFACE = "#1A0F0A", SURFACE_2 = "#241610", TEXT = "#F5EEE1", MUTED = "#CDBFA9", GOLD = "#C8873A", GOLD_SOFT = "rgba(200,135,58,0.14)";
const LINE = "rgba(200,135,58,0.28)", OK = "#9CC07A", BAD = "#E07A5F";
const SERIF = "'Cormorant Garamond',Georgia,serif", SANS = "'DM Sans',sans-serif";
const MAXW = 480;
const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString("en-IN")}`;
type Tab = "menu" | "myorder" | "loyalty" | "events";
export type QrToast = { text: string; retry?: () => void };

// a quiet Newari lattice (the carved-window grid), drawn once in the header
const Lattice = () => (
  <svg width="64" height="28" viewBox="0 0 64 28" aria-hidden style={{ opacity: 0.35 }}>
    <g fill="none" stroke={GOLD} strokeWidth="1">
      <path d="M2 26 V10 Q32 -4 62 10 V26" /><path d="M10 26 V14 Q32 4 54 14 V26" />
      {[16, 24, 32, 40, 48].map(x => <path key={x} d={`M${x} 26 V18`} />)}<path d="M10 20 H54" />
    </g>
  </svg>
);

const btn = (primary: boolean, extra: React.CSSProperties = {}): React.CSSProperties => ({ minHeight: 48, padding: "0 20px", borderRadius: 24, border: primary ? "none" : `1px solid ${LINE}`,
  background: primary ? GOLD : "transparent", color: primary ? BG : TEXT, fontFamily: SANS, fontSize: 15, fontWeight: 700, cursor: "pointer", ...extra });
const input: React.CSSProperties = { width: "100%", minHeight: 48, padding: "0 14px", background: SURFACE_2, border: `1px solid ${LINE}`, borderRadius: 12, color: TEXT, fontFamily: SANS, fontSize: 16 };
const label: React.CSSProperties = { display: "block", fontFamily: SANS, fontSize: 13, color: MUTED, marginBottom: 6 };
const h1: React.CSSProperties = { fontFamily: SERIF, fontSize: 30, fontWeight: 500, color: TEXT, lineHeight: 1.15 };

export function NewQrPage({ q, head, welcome, toast, onToast }: { q: any; head: ReactNode; welcome: ReactNode; toast: QrToast | null; onToast: (t: QrToast | null) => void }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  useEffect(() => { if (!toast || toast.retry) return; const t = setTimeout(() => onToast(null), 5000); return () => clearTimeout(t); }, [toast]);
  const shell = (body: ReactNode) => <>{head}<style>{CSS}</style><div className="nq" style={{ minHeight: "100vh", background: BG, color: TEXT, fontFamily: SANS }}>{body}</div></>;

  if (q.sessionState === "offline" || q.sessionState === "expired") {
    const off = q.sessionState === "offline";
    return shell(<div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 32, textAlign: "center", gap: 14 }}>
      <Lattice /><h1 style={h1}>{off ? T.status.offlineTitle : T.status.expiredTitle}</h1>
      <p style={{ fontSize: 16, color: MUTED, lineHeight: 1.6, maxWidth: 320 }}>{off ? T.status.offline : T.status.expired}</p>
      {off && <button style={btn(true)} onClick={q.retry}>{T.status.retry}</button>}
    </div>);
  }
  if (q.isSuccess) return shell(<div style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 32, textAlign: "center", gap: 12 }}>
    <CheckCircle2 size={44} color={GOLD} aria-hidden /><h1 style={{ ...h1, fontSize: 36 }}>{T.sent.title}</h1>
    <p style={{ fontSize: 16, color: MUTED }}>{T.sent.sub(q.tableLabel, q.orderId)}</p>
    <button style={btn(true, { marginTop: 12 })} onClick={() => { q.setIsSuccess(false); q.switchTab("myorder"); }}>{T.sent.track}</button>
  </div>);

  const loading = q.sessionState === "loading" || q.menuLoading;
  const tabs: [Tab, string, any][] = [["menu", T.tabs.menu, UtensilsCrossed], ["myorder", T.tabs.myorder, Clock], ["loyalty", T.tabs.loyalty, Gift], ...(q.events.rewards.length ? [["events", T.tabs.events, PartyPopper] as [Tab, string, any]] : [])];
  const active: Tab = q.activeTab;
  const liveOrders = (q.myOrders as any[]).filter(o => !["completed", "cancelled"].includes(o.orderStatus)).length;
  return shell(<>
    <header style={{ position: "sticky", top: 0, zIndex: 30, background: BG, borderBottom: `1px solid ${LINE}` }}>
      <div style={{ maxWidth: MAXW, margin: "0 auto", padding: "10px 16px", display: "flex", alignItems: "center", gap: 10 }}>
        <Lattice />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: 12, color: GOLD, letterSpacing: "0.12em", textTransform: "uppercase" }}>{T.brand}</p>
          <p style={{ fontFamily: SERIF, fontSize: 20, color: TEXT, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{loading ? "…" : q.tableLabel}</p>
        </div>
        <button aria-label={T.order.help} aria-expanded={helpOpen} onClick={() => setHelpOpen(o => !o)} style={{ ...btn(false, { padding: "0 14px", minHeight: 44, fontSize: 14, display: "flex", alignItems: "center", gap: 6 }) }}><Bell size={18} aria-hidden />{T.order.helpShort}</button>
      </div>
      {helpOpen && <div style={{ maxWidth: MAXW, margin: "0 auto", padding: "0 16px 12px", display: "flex", gap: 8 }}>
        <button style={btn(true, { flex: 1 })} disabled={!!q.requestSending} onClick={() => { setHelpOpen(false); q.sendRequest("waiter"); }}>{q.requestSending === "waiter" ? T.order.sendingReq : T.order.callWaiter}</button>
        <button style={btn(false, { flex: 1 })} disabled={!!q.requestSending} onClick={() => { setHelpOpen(false); q.sendRequest("bill"); }}>{q.requestSending === "bill" ? T.order.sendingReq : T.order.askBill}</button>
      </div>}
    </header>

    <main style={{ maxWidth: MAXW, margin: "0 auto", padding: `0 16px ${q.cart.length ? 160 : 96}px` }}>
      {active === "menu" && <MenuTab q={q} loading={loading} />}
      {active === "myorder" && <OrderTab q={q} />}
      {active === "loyalty" && <LoyaltyTab q={q} />}
      {active === "events" && <EventsTab q={q} />}
    </main>

    {q.cart.length > 0 && !cartOpen && <div style={{ position: "fixed", left: 0, right: 0, bottom: 72, zIndex: 40, display: "flex", justifyContent: "center", padding: "0 16px" }}>
      <button onClick={() => setCartOpen(true)} style={{ ...btn(true), width: "100%", maxWidth: MAXW - 32, minHeight: 56, display: "flex", alignItems: "center", justifyContent: "space-between", boxShadow: "0 8px 24px rgba(0,0,0,0.45)" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8 }}><ChevronUp size={18} aria-hidden />{T.cart.view(q.totalItems)}</span><span>{rs(q.subtotal)}{q.vatInfo?.active && <span style={{ display: "block", fontSize: 12, fontWeight: 500 }}>{T.menu.vatExtra(q.vatInfo.rate ?? 13)}</span>}</span>
      </button>
    </div>}
    {cartOpen && q.cart.length > 0 && <CartSheet q={q} onClose={() => setCartOpen(false)} />}

    {toast && <div role="status" aria-live="polite" style={{ position: "fixed", left: 0, right: 0, bottom: q.cart.length ? 140 : 84, zIndex: 60, display: "flex", justifyContent: "center", padding: "0 16px" }}>
      <button onClick={() => { const r = toast.retry; onToast(null); r?.(); }} style={{ width: "100%", maxWidth: MAXW - 32, minHeight: 52, padding: "12px 16px", borderRadius: 14, border: `1px solid ${toast.retry ? BAD : LINE}`,
        background: SURFACE_2, color: TEXT, fontFamily: SANS, fontSize: 15, textAlign: "left", boxShadow: "0 8px 24px rgba(0,0,0,0.5)", cursor: "pointer" }}>{toast.text}</button>
    </div>}

    <nav aria-label="QR page" style={{ position: "fixed", left: 0, right: 0, bottom: 0, zIndex: 50, background: BG, borderTop: `1px solid ${LINE}`, paddingBottom: "env(safe-area-inset-bottom)" }}>
      <div style={{ maxWidth: MAXW, margin: "0 auto", display: "flex" }}>
        {tabs.map(([k, l, Icon]) => <button key={k} aria-current={active === k ? "page" : undefined} onClick={() => q.switchTab(k)}
          style={{ flex: 1, minHeight: 64, background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4, color: active === k ? GOLD : MUTED, position: "relative" }}>
          <Icon size={24} strokeWidth={active === k ? 2.2 : 1.7} aria-hidden />
          <span style={{ fontSize: 12, fontWeight: active === k ? 700 : 500 }}>{l}</span>
          {k === "myorder" && liveOrders > 0 && <span style={{ position: "absolute", top: 8, left: "55%", minWidth: 18, height: 18, borderRadius: 9, background: GOLD, color: BG, fontSize: 12, fontWeight: 700, lineHeight: "18px" }}>{liveOrders}</span>}
        </button>)}
      </div>
    </nav>
    {welcome}
  </>);
}

// ── Menu (owner, 2026-12-13): category first. Landing: search (the whole menu), Popular (bestsellers), a grid of category
// cards. A category shows only its items under a sticky "← All categories · <name>"; the phone's Back and swipe-back return
// to the landing page through the browser history (a history entry per opened category, never leaving the app); the last
// category is remembered for the browser session; "Next: <category> →" at the end. ──
const CAT_KEY = "lhc_qr_cat";
function useCategoryHistory(cats: any[]) {
  const [cat, setCat] = useState<number | null>(() => {
    const st = typeof window !== "undefined" ? window.history.state : null;
    if (st && typeof st.nqCat === "number") return st.nqCat;
    try { const r = Number(sessionStorage.getItem(CAT_KEY)); return r > 0 ? r : null; } catch { return null; }
  });
  // a remembered category opens on top of the landing page, so Back still lands on the categories
  useEffect(() => { if (cat != null && window.history.state?.nqCat !== cat) window.history.pushState({ ...(window.history.state ?? {}), nqCat: cat }, ""); }, []);
  useEffect(() => {
    const onPop = (e: PopStateEvent) => setCat(typeof e.state?.nqCat === "number" ? e.state.nqCat : null);
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => { try { if (cat != null) sessionStorage.setItem(CAT_KEY, String(cat)); else sessionStorage.removeItem(CAT_KEY); } catch { /* private mode */ } }, [cat]);
  useEffect(() => { if (cat != null && cats.length && !cats.some(c => c.id === cat)) setCat(null); }, [cats, cat]); // a category gone from the menu
  const open = (id: number) => { window.history.pushState({ ...(window.history.state ?? {}), nqCat: id }, ""); setCat(id); window.scrollTo({ top: 0 }); };
  const next = (id: number) => { window.history.replaceState({ ...(window.history.state ?? {}), nqCat: id }, ""); setCat(id); window.scrollTo({ top: 0 }); }; // Back still goes to the categories
  const back = () => { if (window.history.state?.nqCat != null) window.history.back(); else setCat(null); };
  return { cat, open, next, back };
}

function MenuTab({ q, loading }: { q: any; loading: boolean }) {
  const cats: any[] = q.categories;
  const nav = useCategoryHistory(cats);
  const [term, setTerm] = useState("");
  if (loading) return <div aria-busy="true" aria-label={T.status.loading} style={{ paddingTop: 12 }}>
    <div className="nq-sk" style={{ height: 48, borderRadius: 12, marginBottom: 16 }} />
    <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>{[0, 1, 2].map(i => <div key={i} className="nq-sk" style={{ width: 140, height: 150, borderRadius: 14, flexShrink: 0 }} />)}</div>
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>{[0, 1, 2, 3].map(i => <div key={i} className="nq-sk" style={{ height: 130, borderRadius: 16 }} />)}</div>
    <p style={{ fontSize: 14, color: MUTED, textAlign: "center", marginTop: 14 }}>{T.status.loading}</p>
  </div>;
  if (!cats.length) return <p style={{ fontSize: 16, color: MUTED, padding: "32px 0", textAlign: "center" }}>{T.menu.empty}</p>;
  const sortItems = (items: any[]) => [...items].sort((a, b) => Number(!!b.isBestseller) - Number(!!a.isBestseller) || a.name.localeCompare(b.name));
  const open = nav.cat != null ? cats.find(c => c.id === nav.cat) : null;

  if (open) {
    const idx = cats.indexOf(open), nextCat = cats[idx + 1];
    return <div>
      <div style={{ position: "sticky", top: 69, zIndex: 20, background: BG, padding: "8px 0", borderBottom: `1px solid ${LINE}` }}>
        <button onClick={nav.back} style={{ minHeight: 48, display: "flex", alignItems: "center", gap: 8, background: "none", border: "none", color: TEXT, cursor: "pointer", padding: 0, maxWidth: "100%" }}>
          <ChevronLeft size={22} color={GOLD} aria-hidden />
          <span style={{ fontSize: 14, color: GOLD, fontWeight: 600, whiteSpace: "nowrap" }}>{T.menu.allCategories}</span>
          <span aria-hidden style={{ color: MUTED }}>·</span>
          <span style={{ fontFamily: SERIF, fontSize: 22, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{open.name}</span>
        </button>
      </div>
      <div style={{ display: "grid", gap: 12, marginTop: 12 }}>{sortItems(open.items).map(i => <ItemCard key={i.id} i={i} q={q} />)}</div>
      {nextCat && <button onClick={() => nav.next(nextCat.id)} style={{ ...btn(false), width: "100%", marginTop: 18, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 }}>{T.menu.next(nextCat.name)}<ChevronRight size={18} aria-hidden /></button>}
    </div>;
  }

  const t = term.trim().toLowerCase();
  const results = t ? cats.flatMap(c => sortItems(c.items.filter((i: any) => i.name.toLowerCase().includes(t) || (i.description ?? "").toLowerCase().includes(t))).map((i: any) => ({ i, cat: c.name }))) : [];
  const popular = cats.flatMap(c => c.items).filter((i: any) => i.isBestseller);
  return <div>
    <div style={{ position: "sticky", top: 69, zIndex: 20, background: BG, padding: "12px 0 8px" }}>
      <div style={{ position: "relative" }}>
        <Search size={18} color={MUTED} aria-hidden style={{ position: "absolute", left: 14, top: 15 }} />
        <input aria-label={T.menu.search} placeholder={T.menu.search} value={term} onChange={e => setTerm(e.target.value)} style={{ ...input, paddingLeft: 42, paddingRight: 44 }} />
        {term && <button aria-label={T.menu.searchClear} onClick={() => setTerm("")} style={{ position: "absolute", right: 2, top: 2, width: 44, height: 44, background: "none", border: "none", color: MUTED, cursor: "pointer" }}><X size={18} aria-hidden /></button>}
      </div>
    </div>
    {t ? <section aria-label={T.menu.results(results.length)}>
      <p role="status" style={{ fontSize: 14, color: MUTED, margin: "4px 0 10px" }}>{results.length ? T.menu.results(results.length) : T.menu.noResults(term.trim())}</p>
      <div style={{ display: "grid", gap: 12 }}>{results.map(r => <ItemCard key={r.i.id} i={r.i} q={q} label={r.cat} />)}</div>
    </section> : <>
      {popular.length > 0 && <section aria-label={T.menu.popular} style={{ marginTop: 4 }}>
        <h2 style={{ fontFamily: SERIF, fontSize: 24, fontWeight: 500, margin: "4px 0 10px" }}>{T.menu.popular}</h2>
        <div style={{ display: "flex", gap: 10, overflowX: "auto", paddingBottom: 4, scrollbarWidth: "none", margin: "0 -16px", padding: "0 16px 4px" }}>
          {popular.map((i: any) => { const n = q.cartQty(i.id); return <div key={i.id} style={{ flexShrink: 0, width: 150, background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 14, overflow: "hidden" }}>
            {i.imageUrl ? <img src={i.imageUrl} alt="" loading="lazy" style={{ display: "block", width: "100%", height: 96, objectFit: "cover", background: SURFACE_2 }} /> : <div aria-hidden style={{ height: 96, display: "flex", alignItems: "center", justifyContent: "center", background: GOLD_SOFT }}><UtensilsCrossed size={28} color={GOLD} /></div>}
            <div style={{ padding: "8px 10px 10px" }}>
              <p style={{ fontFamily: SERIF, fontSize: 16, fontWeight: 600, lineHeight: 1.2, minHeight: 38, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{i.name}</p>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginTop: 6 }}>
                <span style={{ fontSize: 15, fontWeight: 700, color: GOLD }}>{rs(Number(i.price))}</span>
                <button aria-label={n ? T.menu.more(i.name) : T.menu.add(i.name)} onClick={() => q.addToCart(i)} style={{ position: "relative", width: 44, height: 44, borderRadius: 22, border: "none", background: GOLD, color: BG, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>
                  <Plus size={20} aria-hidden />{n > 0 && <span style={{ position: "absolute", top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, background: TEXT, color: BG, fontSize: 12, fontWeight: 700, lineHeight: "20px" }}>{n}</span>}
                </button>
              </div>
            </div>
          </div>; })}
        </div>
      </section>}
      <section aria-label={T.menu.categories} style={{ marginTop: 16 }}>
        <h2 style={{ fontFamily: SERIF, fontSize: 24, fontWeight: 500, margin: "4px 0 10px" }}>{T.menu.categories}</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {cats.map(c => { const photo = c.items.find((i: any) => i.imageUrl)?.imageUrl; const Icon = /coffee|tea|drink|beverage|juice|shake/i.test(c.name) ? Coffee : UtensilsCrossed;
            return <button key={c.id} onClick={() => nav.open(c.id)} style={{ textAlign: "left", background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 16, overflow: "hidden", cursor: "pointer", color: TEXT, padding: 0, minHeight: 130 }}>
              {photo ? <img src={photo} alt="" loading="lazy" style={{ display: "block", width: "100%", height: 84, objectFit: "cover", background: SURFACE_2 }} /> : <div aria-hidden style={{ height: 84, display: "flex", alignItems: "center", justifyContent: "center", background: GOLD_SOFT }}><Icon size={32} color={GOLD} /></div>}
              <span style={{ display: "block", padding: "8px 12px 0", fontFamily: SERIF, fontSize: 18, fontWeight: 600, lineHeight: 1.2 }}>{c.name}</span>
              <span style={{ display: "block", padding: "2px 12px 10px", fontSize: 13, color: MUTED }}>{T.menu.itemCount(c.items.length)}</span>
            </button>; })}
        </div>
      </section>
      <p style={{ fontFamily: SERIF, fontStyle: "italic", fontSize: 14, color: MUTED, textAlign: "center", marginTop: 24 }}>{T.menu.footer}</p>
    </>}
  </div>;
}

// a dish: photo on top, price, the + that becomes a stepper; tap the text for the full description, the video and the note
function ItemCard({ i, q, label }: { i: any; q: any; label?: string }) {
  const n = q.cartQty(i.id), open = !!q.expandedItems[i.id], video = !!q.videoExpandedItems[i.id];
  const hasMore = !!i.description || !!i.videoUrl || n > 0;
  const DishMedia = q.DishMedia;
  return <article style={{ background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 16, overflow: "hidden" }}>
    {i.imageUrl && <img src={i.imageUrl} alt="" loading="lazy" style={{ display: "block", width: "100%", aspectRatio: "16 / 10", objectFit: "cover", background: SURFACE_2 }} />}
    <div style={{ padding: "12px 14px 14px", display: "flex", gap: 12, alignItems: "flex-end" }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        {label && <p style={{ fontSize: 12, color: GOLD, letterSpacing: "0.06em", textTransform: "uppercase", marginBottom: 4 }}>{label}</p>}
        {i.isBestseller && <span style={{ display: "inline-block", marginBottom: 6, padding: "3px 10px", borderRadius: 12, background: GOLD_SOFT, border: `1px solid ${LINE}`, color: GOLD, fontSize: 12, fontWeight: 700 }}>{T.menu.bestseller}</span>}
        <h3 style={{ fontFamily: SERIF, fontSize: 20, fontWeight: 600, color: TEXT, lineHeight: 1.2 }}>{i.name}</h3>
        {i.description && <p style={{ fontSize: 14, color: MUTED, lineHeight: 1.45, marginTop: 4, ...(open ? {} : { display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }) }}>{i.description}</p>}
        <p style={{ fontSize: 17, fontWeight: 700, color: GOLD, marginTop: 8 }}>{rs(Number(i.price))}{q.vatInfo?.active && <span style={{ fontSize: 12, fontWeight: 500, color: MUTED, marginLeft: 6 }}>{T.menu.vatExtra(q.vatInfo.rate ?? 13)}</span>}</p>
      </div>
      {n === 0 ? <button aria-label={T.menu.add(i.name)} onClick={() => q.addToCart(i)} style={{ flexShrink: 0, width: 52, height: 52, borderRadius: 26, border: "none", background: GOLD, color: BG, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Plus size={24} aria-hidden /></button>
        : <Stepper name={i.name} n={n} onLess={() => q.updateQty(i.id, -1)} onMore={() => q.updateQty(i.id, 1)} />}
    </div>
    {hasMore && <button aria-expanded={open} onClick={() => q.toggleExpand(i.id)} style={{ width: "100%", minHeight: 44, display: "flex", alignItems: "center", justifyContent: "center", gap: 6, background: "none", border: "none", borderTop: `1px solid ${LINE}`, color: GOLD, fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
      {open ? T.menu.hideDetails : i.videoUrl ? T.menu.watch : n > 0 ? T.menu.noteToggle : T.menu.details}<ChevronDown size={16} aria-hidden style={{ transform: open ? "rotate(180deg)" : undefined }} />
    </button>}
    {open && <div style={{ padding: "0 14px 14px", display: "grid", gap: 12 }}>
      {i.videoUrl && <>
        <button aria-expanded={video} onClick={() => q.toggleVideoExpand(i.id)} style={{ ...btn(false, { display: "flex", alignItems: "center", justifyContent: "center", gap: 8 }) }}><Play size={18} aria-hidden />{video ? T.menu.hideVideo : T.menu.watch}</button>
        {video && <div style={{ borderRadius: 12, overflow: "hidden", border: `1px solid ${LINE}`, height: 210, position: "relative", isolation: "isolate" }}>{/* the player's mute button stays inside this frame, under the order sheet */}
          <DishMedia item={i} height="100%" variant="hero" muted={q.mutedItems[i.id] !== false} onToggleMute={() => q.toggleMute(i.id)} />
        </div>}
      </>}
      {n > 0 && <ItemNote q={q} id={i.id} />}
    </div>}
  </article>;
}

// the note on one dish, exactly as the old look keeps it (a draft, then "Add note"; the order sends drafts too)
function ItemNote({ q, id }: { q: any; id: number }) {
  const saved = q.cart.find((c: any) => c.id === id)?.itemNote ?? "";
  const draft = q.noteDrafts[id];
  if (draft === undefined && saved) return <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "6px 10px", borderRadius: 12, background: SURFACE_2 }}>
    <CheckCircle2 size={16} color={OK} aria-hidden style={{ flexShrink: 0 }} />
    <span style={{ flex: 1, minWidth: 0, fontSize: 14, color: TEXT, overflowWrap: "anywhere" }}>{T.menu.noteSaved(saved)}</span>
    <button style={btn(false, { minHeight: 44, padding: "0 12px", fontSize: 14 })} onClick={() => q.setNoteDrafts((p: any) => ({ ...p, [id]: saved }))}>{T.menu.noteEdit}</button>
    <button style={btn(false, { minHeight: 44, padding: "0 10px", fontSize: 14, border: "none" })} onClick={() => q.updateItemNote(id, "")}>{T.menu.noteRemove}</button>
  </div>;
  return <div>
    <div style={{ display: "flex", gap: 8 }}>
      <input aria-label={T.menu.note} placeholder={T.menu.notePlaceholder} value={draft ?? ""} onChange={e => { const v = e.target.value; q.setNoteDrafts((p: any) => ({ ...p, [id]: v })); }}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); q.attachItemNote(id); } }} style={{ ...input, fontSize: 15 }} />
      <button style={btn(true, { flexShrink: 0, padding: "0 14px", fontSize: 14 })} disabled={!(draft ?? "").trim()} onClick={() => q.attachItemNote(id)}>{T.menu.noteSave}</button>
    </div>
    {(draft ?? "").trim() && <p style={{ fontSize: 13, color: MUTED, marginTop: 6 }}>{T.menu.noteHint}</p>}
  </div>;
}

const Stepper = ({ name, n, onLess, onMore }: { name: string; n: number; onLess: () => void; onMore: () => void }) => (
  <div style={{ flexShrink: 0, display: "flex", alignItems: "center", gap: 2, background: SURFACE_2, border: `1px solid ${GOLD}`, borderRadius: 26 }}>
    <button aria-label={T.menu.less(name)} onClick={onLess} style={{ width: 48, height: 48, border: "none", background: "none", color: TEXT, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Minus size={20} aria-hidden /></button>
    <span aria-live="polite" style={{ minWidth: 22, textAlign: "center", fontSize: 17, fontWeight: 700 }}>{n}</span>
    <button aria-label={T.menu.more(name)} onClick={onMore} style={{ width: 48, height: 48, border: "none", borderRadius: 24, background: GOLD, color: BG, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}><Plus size={20} aria-hidden /></button>
  </div>
);

// ── the order sheet: items, the whole-order note, Send ──
function CartSheet({ q, onClose }: { q: any; onClose: () => void }) {
  const draft = q.orderNoteDraft;
  return <div role="dialog" aria-modal="true" aria-label={T.cart.title} style={{ position: "fixed", inset: 0, zIndex: 55, background: "rgba(15,8,5,0.75)", display: "flex", alignItems: "flex-end", justifyContent: "center" }} onClick={onClose}>
    <div onClick={e => e.stopPropagation()} style={{ width: "100%", maxWidth: MAXW, maxHeight: "86vh", overflowY: "auto", background: SURFACE, borderTop: `1px solid ${LINE}`, borderRadius: "20px 20px 0 0", padding: "16px 16px calc(16px + env(safe-area-inset-bottom))" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
        <h2 style={{ ...h1, fontSize: 26 }}>{T.cart.title}</h2>
        <button aria-label={T.cart.close} onClick={onClose} style={{ width: 44, height: 44, border: "none", background: "none", color: MUTED, cursor: "pointer" }}><X size={22} aria-hidden /></button>
      </div>
      {q.cart.map((c: any) => <div key={c.id} style={{ padding: "10px 0", borderBottom: `1px solid ${LINE}` }}><div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}><p style={{ fontSize: 16, color: TEXT }}>{c.name}</p><p style={{ fontSize: 14, color: MUTED }}>{rs(c.price * c.quantity)}</p></div>
        <Stepper name={c.name} n={c.quantity} onLess={() => q.updateQty(c.id, -1)} onMore={() => q.updateQty(c.id, 1)} />
      </div><div style={{ marginTop: 8 }}><ItemNote q={q} id={c.id} /></div></div>)}
      <div style={{ marginTop: 14 }}>
        {draft === null && q.notes ? <div style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 12px", borderRadius: 12, background: SURFACE_2 }}>
          <span style={{ flex: 1, fontSize: 14, color: TEXT, overflowWrap: "anywhere" }}>{T.cart.noteSaved(q.notes)}</span>
          <button style={{ ...btn(false, { minHeight: 44, padding: "0 12px", fontSize: 14 }) }} onClick={() => q.setOrderNoteDraft(q.notes)}>{T.cart.noteEdit}</button>
          <button style={{ ...btn(false, { minHeight: 44, padding: "0 12px", fontSize: 14, border: "none" }) }} onClick={() => q.setNotes("")}>{T.cart.noteRemove}</button>
        </div> : <div style={{ display: "flex", gap: 8 }}>
          <input aria-label={T.cart.note} placeholder={T.cart.note} value={draft ?? ""} onChange={e => q.setOrderNoteDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); q.attachOrderNote(); } }} style={{ ...input, fontSize: 15 }} />
          <button style={btn(false, { flexShrink: 0, padding: "0 14px", fontSize: 14 })} disabled={!(draft ?? "").trim()} onClick={q.attachOrderNote}>{T.cart.noteSave}</button>
        </div>}
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", margin: "16px 0 12px" }}>
        <span style={{ fontSize: 16, color: MUTED }}>{T.cart.total}</span>
        <span style={{ fontFamily: SERIF, fontSize: 28, fontWeight: 600, color: GOLD }}>{rs(q.subtotal)}{q.vatInfo?.active && <span style={{ fontFamily: SANS, fontSize: 13, color: MUTED, marginLeft: 6 }}>{T.menu.vatExtra(q.vatInfo.rate ?? 13)}</span>}</span>
      </div>
      <button style={btn(true, { width: "100%", minHeight: 56, fontSize: 17 })} disabled={q.isSubmitting} onClick={q.placeOrder}>{q.isSubmitting ? T.cart.sending : T.cart.send}</button>
    </div>
  </div>;
}

// ── My order: the bill on top, a 4-step status per order with the current step large, help close at hand ──
const STEP: Record<string, number> = { pending: 0, preparing: 1, ready: 2, served: 3, completed: 3 };
function OrderTab({ q }: { q: any }) {
  const orders = (q.myOrders as any[]).slice().sort((a, b) => b.id - a.id);
  const live = orders.filter(o => o.orderStatus !== "cancelled");
  const total = live.reduce((t, o) => t + Number(o.totalAmount), 0);
  return <div style={{ paddingTop: 18 }}>
    <h1 style={h1}>{T.order.title}</h1>
    {!orders.length ? <div style={{ marginTop: 20, padding: 24, border: `1px dashed ${LINE}`, borderRadius: 16, textAlign: "center" }}>
      <p style={{ fontSize: 16, color: MUTED, marginBottom: 14 }}>{T.order.none}</p>
      <button style={btn(true)} onClick={() => q.switchTab("menu")}>{T.order.toMenu}</button>
    </div> : <>
      <div style={{ marginTop: 14, padding: 16, background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 16 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}><span style={{ fontSize: 15, color: MUTED }}>{T.order.total}</span><span style={{ fontFamily: SERIF, fontSize: 30, fontWeight: 600, color: GOLD }}>{rs(total)}</span></div>
        <ul style={{ listStyle: "none", marginTop: 8 }}>{live.flatMap(o => o.items).map((it: any) => <li key={it.id} style={{ padding: "4px 0", fontSize: 15, color: TEXT }}><div style={{ display: "flex", justifyContent: "space-between" }}><span>{it.quantity} × {it.menuItemName}</span><span style={{ color: MUTED }}>{rs(Number(it.subtotal))}</span></div>{it.notes && <p style={{ fontSize: 14, color: GOLD, fontStyle: "italic", marginLeft: 16 }}>↳ {it.notes}</p>}</li>)}</ul>
      </div>
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button style={btn(true, { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 })} disabled={!!q.requestSending} onClick={() => q.sendRequest("waiter")}><Bell size={18} aria-hidden />{q.requestSending === "waiter" ? T.order.sendingReq : T.order.callWaiter}</button>
        <button style={btn(false, { flex: 1, display: "flex", alignItems: "center", justifyContent: "center", gap: 6 })} disabled={!!q.requestSending} onClick={() => q.sendRequest("bill")}><ReceiptText size={18} aria-hidden />{q.requestSending === "bill" ? T.order.sendingReq : T.order.askBill}</button>
      </div>
      {orders.map(o => {
        const cancelled = o.orderStatus === "cancelled", at = STEP[o.orderStatus] ?? 0;
        return <section key={o.id} aria-label={`#${o.id}`} style={{ marginTop: 14, padding: 16, background: SURFACE, border: `1px solid ${cancelled ? BAD : LINE}`, borderRadius: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 14, color: MUTED }}><span>#{o.id}</span><span style={{ color: o.paymentStatus === "paid" ? OK : MUTED }}>{o.paymentStatus === "paid" ? T.order.paid : T.order.unpaid}</span></div>
          {cancelled ? <p style={{ fontFamily: SERIF, fontSize: 26, color: BAD, marginTop: 6 }}>{T.order.cancelled}</p> : <>
            <p style={{ fontFamily: SERIF, fontSize: 28, fontWeight: 600, color: GOLD, marginTop: 4 }} aria-live="polite">{T.order.stepNow(T.order.steps[at])}</p>
            <ol style={{ listStyle: "none", display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6, marginTop: 10 }}>
              {T.order.steps.map((s, k) => <li key={s} aria-current={k === at ? "step" : undefined} style={{ textAlign: "center" }}>
                <div style={{ height: 6, borderRadius: 3, background: k <= at ? GOLD : SURFACE_2 }} />
                <span style={{ display: "block", marginTop: 6, fontSize: k === at ? 14 : 12, fontWeight: k === at ? 700 : 500, color: k <= at ? TEXT : MUTED }}>{s}</span>
              </li>)}
            </ol>
          </>}
          <p style={{ fontSize: 14, color: MUTED, marginTop: 10 }}>{o.items.map((it: any) => `${it.quantity} × ${it.menuItemName}`).join(", ")}</p>
        </section>;
      })}
    </>}
  </div>;
}

// ── Loyalty: points and a ring to the next reward (the server's levels), reward cards, sign in by phone then code ──
function LoyaltyTab({ q }: { q: any }) {
  const L = q.loyalty, c = L.customer;
  const tiers: any[] = [...L.tiers].sort((a, b) => a.pointsRequired - b.pointsRequired);
  if (!c) return <div style={{ paddingTop: 18 }}><h1 style={h1}>{T.loyalty.title}</h1>{L.rsPerPoint != null && <p style={{ fontSize: 15, color: MUTED, marginTop: 6 }}>{T.loyalty.rule(L.rsPerPoint)}</p>}<SignIn L={L} /></div>;
  const next = tiers.find(t => c.totalPoints < t.pointsRequired);
  const prev = [...tiers].reverse().find(t => c.totalPoints >= t.pointsRequired);
  const from = prev?.pointsRequired ?? 0, pct = next ? Math.max(0, Math.min(1, (c.totalPoints - from) / (next.pointsRequired - from))) : 1;
  const R = 52, C = 2 * Math.PI * R;
  return <div style={{ paddingTop: 18 }}>
    <h1 style={h1}>{T.loyalty.title}</h1>
    <div style={{ marginTop: 14, padding: 18, background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 16, display: "flex", alignItems: "center", gap: 18 }}>
      <svg width="124" height="124" viewBox="0 0 124 124" role="img" aria-label={next ? T.loyalty.toNext(next.pointsRequired - c.totalPoints, next.name) : T.loyalty.allReached}>
        <circle cx="62" cy="62" r={R} fill="none" stroke={SURFACE_2} strokeWidth="10" />
        <circle cx="62" cy="62" r={R} fill="none" stroke={GOLD} strokeWidth="10" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (1 - pct)} transform="rotate(-90 62 62)" />
        <text x="62" y="62" textAnchor="middle" fill={TEXT} style={{ fontFamily: SERIF, fontSize: 30, fontWeight: 600 }}>{c.totalPoints}</text>
        <text x="62" y="82" textAnchor="middle" fill={MUTED} style={{ fontFamily: SANS, fontSize: 12 }}>{T.loyalty.points}</text>
      </svg>
      <div style={{ minWidth: 0 }}>
        <p style={{ fontFamily: SERIF, fontSize: 22, color: TEXT }}>{c.name}</p>
        <p style={{ fontSize: 15, color: GOLD, marginTop: 4, fontWeight: 600 }}>{next ? T.loyalty.toNext(next.pointsRequired - c.totalPoints, next.name) : T.loyalty.allReached}</p>
        {L.rsPerPoint != null && <p style={{ fontSize: 14, color: MUTED, marginTop: 4 }}>{T.loyalty.rule(L.rsPerPoint)}</p>}
      </div>
    </div>
    {!tiers.length && <p style={{ fontSize: 15, color: MUTED, marginTop: 14 }}>{T.loyalty.noRewards}</p>}
    <div style={{ display: "grid", gap: 10, marginTop: 14 }}>{tiers.map(t => {
      const unlocked = c.totalPoints >= t.pointsRequired, claimed = L.redeemedLevels.includes(t.level);
      const text = (c.loopNumber ?? 1) >= 2 && t.resetsCycle && t.repeatReward ? t.repeatReward : t.reward;
      return <div key={t.level} style={{ padding: 14, background: SURFACE, border: `1px solid ${claimed ? OK : unlocked ? GOLD : LINE}`, borderRadius: 14, display: "flex", gap: 12, alignItems: "center" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ fontSize: 12, fontWeight: 700, color: claimed ? OK : unlocked ? GOLD : MUTED, display: "flex", alignItems: "center", gap: 4 }}>{!unlocked && <Lock size={12} aria-hidden />}{t.name} · {t.pointsRequired} {T.loyalty.points} · {claimed ? T.loyalty.claimed : unlocked ? T.loyalty.unlocked : T.loyalty.locked}</p>
          <p style={{ fontFamily: SERIF, fontSize: 18, color: TEXT, marginTop: 4, lineHeight: 1.3 }}>{text}</p>
          {!unlocked && <p style={{ fontSize: 13, color: MUTED, marginTop: 4 }}>{T.loyalty.away(t.pointsRequired - c.totalPoints)}</p>}
        </div>
        {unlocked && !claimed && <button style={btn(true, { flexShrink: 0, padding: "0 18px" })} disabled={L.redeemLoading} onClick={() => L.handleRedeem(t.level)}>{T.loyalty.claim}</button>}
      </div>;
    })}</div>
    <button style={btn(false, { marginTop: 16, border: "none", color: MUTED, fontWeight: 500, textDecoration: "underline" })} onClick={L.reset}>{T.loyalty.notYou}</button>
  </div>;
}

function SignIn({ L }: { L: any }) {
  const err = (t: string) => t ? <p role="alert" style={{ fontSize: 15, color: BAD, marginTop: 10 }}>{t}</p> : null;
  const box: React.CSSProperties = { marginTop: 16, padding: 18, background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 16, display: "grid", gap: 12 };
  if (L.mode === "signup") return <div style={box}>
    <h2 style={{ ...h1, fontSize: 24 }}>{T.loyalty.joinTitle}</h2>
    <div><label style={label} htmlFor="nq-sn">{T.loyalty.name}</label><input id="nq-sn" style={input} value={L.signup.name} onChange={e => L.setSignup({ ...L.signup, name: e.target.value })} /></div>
    <div><label style={label} htmlFor="nq-sp">{T.loyalty.phone}</label><div style={{ display: "flex", gap: 8 }}>
      <select aria-label={T.loyalty.country} style={{ ...input, width: 110 }} value={L.signup.countryCode} onChange={e => L.setSignup({ ...L.signup, countryCode: e.target.value })}>{L.countries.map((k: any) => <option key={k.code} value={k.code}>{k.code}</option>)}</select>
      <input id="nq-sp" style={input} inputMode="tel" value={L.signup.phone} onChange={e => L.setSignup({ ...L.signup, phone: e.target.value })} /></div></div>
    <div><label style={label} htmlFor="nq-se">{T.loyalty.email}</label><input id="nq-se" style={input} type="email" inputMode="email" value={L.signup.email} onChange={e => L.setSignup({ ...L.signup, email: e.target.value })} /></div>
    {err(L.signupError)}
    <button style={btn(true)} disabled={L.signupLoading} onClick={L.doSignup}>{L.signupLoading ? "…" : T.loyalty.joinNow}</button>
    <button style={btn(false)} onClick={() => { L.setMode("main"); L.setSignupError(""); }}>{T.loyalty.back}</button>
  </div>;
  if (L.step === "verify") return <div style={box}>
    <div><label style={label} htmlFor="nq-otp">{T.loyalty.code}</label><input id="nq-otp" style={{ ...input, fontSize: 22, letterSpacing: "0.3em" }} inputMode="numeric" autoComplete="one-time-code" value={L.otp} onChange={e => L.setOtp(e.target.value.replace(/\D/g, ""))} /></div>
    {err(L.error)}
    <button style={btn(true)} disabled={L.loading} onClick={L.verifyOtp}>{L.loading ? "…" : T.loyalty.checkCode}</button>
    <button style={btn(false)} onClick={() => { L.setStep("enter"); L.setError(""); }}>{T.loyalty.back}</button>
  </div>;
  return <div style={box}>
    <h2 style={{ ...h1, fontSize: 24 }}>{T.loyalty.signInTitle}</h2>
    <div><label style={label} htmlFor="nq-ph">{T.loyalty.phone}</label><div style={{ display: "flex", gap: 8 }}>
      <select aria-label={T.loyalty.country} style={{ ...input, width: 110 }} value={L.country} onChange={e => L.setCountry(e.target.value)}>{L.countries.map((k: any) => <option key={k.code} value={k.code}>{k.code}</option>)}</select>
      <input id="nq-ph" style={input} inputMode="tel" autoComplete="tel-national" value={L.phone} onChange={e => L.setPhone(e.target.value)} /></div></div>
    <div><label style={label} htmlFor="nq-em">{T.loyalty.email}</label><input id="nq-em" style={input} type="email" inputMode="email" autoComplete="email" value={L.email} onChange={e => L.setEmail(e.target.value)} /></div>
    {err(L.error)}
    <button style={btn(true)} disabled={L.loading} onClick={L.requestOtp}>{L.loading ? "…" : T.loyalty.sendCode}</button>
    <button style={btn(false)} onClick={() => L.setMode("signup")}>{T.loyalty.join}</button>
  </div>;
}

// ── Events: the rules first, then the steps (the admin's, else the built-in three), then the Reel and Post rewards (all from the server) ──
function EventsTab({ q }: { q: any }) {
  const ev = q.events;
  const group = (kind: string, title: string, unit: string) => {
    const list = ev.rewards.filter((r: any) => r.kind === kind);
    return list.length ? <section style={{ marginTop: 18 }}>
      <h2 style={{ fontFamily: SERIF, fontSize: 22, color: TEXT, marginBottom: 8 }}>{title}</h2>
      <div style={{ display: "grid", gap: 10 }}>{list.map((r: any) => <div key={`${r.kind}${r.threshold}`} style={{ padding: 14, background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 14, display: "flex", alignItems: "center", gap: 12 }}>
        <span style={{ flexShrink: 0, minWidth: 86, padding: "8px 10px", borderRadius: 12, background: GOLD_SOFT, color: GOLD, fontWeight: 700, fontSize: 15, textAlign: "center" }}>{r.threshold.toLocaleString("en-IN")}<span style={{ display: "block", fontSize: 12, fontWeight: 500 }}>{unit}</span></span>
        <span style={{ fontFamily: SERIF, fontSize: 18, color: TEXT, lineHeight: 1.3 }}>{r.name}</span>
      </div>)}</div>
    </section> : null;
  };
  return <div style={{ paddingTop: 18 }}>
    <h1 style={h1}>{T.events.title}</h1>
    {!ev.rewards.length ? <p style={{ fontSize: 16, color: MUTED, marginTop: 14 }}>{T.events.none}</p> : <>
      {ev.rules && <section style={{ marginTop: 14, padding: 14, background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 14 }}>
        <h2 style={{ fontSize: 13, color: GOLD, letterSpacing: "0.1em", textTransform: "uppercase" }}>{T.events.rules}</h2>
        <p style={{ fontSize: 15, color: TEXT, lineHeight: 1.6, whiteSpace: "pre-line", marginTop: 6, textWrap: "pretty" } as any}>{ev.rules}</p>
      </section>}
      <h2 style={{ fontSize: 13, color: GOLD, letterSpacing: "0.1em", textTransform: "uppercase", marginTop: 14 }}>{T.events.stepsTitle}</h2>
      <ol style={{ listStyle: "none", display: "grid", gap: 8, marginTop: 8 }}>{eventStepsOr(ev.steps).map((s, k) => <li key={k} style={{ display: "flex", alignItems: "center", gap: 12, padding: 12, background: SURFACE, border: `1px solid ${LINE}`, borderRadius: 14 }}>
        <span aria-hidden style={{ flexShrink: 0, width: 36, height: 36, borderRadius: 18, background: GOLD, color: BG, fontWeight: 700, fontSize: 16, display: "flex", alignItems: "center", justifyContent: "center" }}>{k + 1}</span>
        <span style={{ fontSize: 15, color: TEXT, lineHeight: 1.4 }}>{s}</span>
      </li>)}</ol>
      {group("reel", T.events.reels, T.events.views)}
      {group("post", T.events.posts, T.events.likes)}
    </>}
  </div>;
}

const CSS = `
  .nq button:focus-visible, .nq input:focus-visible, .nq select:focus-visible, .nq summary:focus-visible { outline: 2px solid ${GOLD}; outline-offset: 2px; }
  .nq button:disabled { opacity: 0.6; cursor: wait; }
  .nq button { transition-property: transform, background-color, opacity; transition-duration: 150ms; }
  .nq button:active:not(:disabled) { transform: scale(0.97); }
  .nq-sk { background: linear-gradient(90deg, ${SURFACE} 0%, ${SURFACE_2} 50%, ${SURFACE} 100%); background-size: 200% 100%; animation: nqsk 1.2s ease-in-out infinite; }
  @keyframes nqsk { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  .nq input::placeholder { color: ${MUTED}; opacity: 0.8; }
  @media (prefers-reduced-motion: reduce) { .nq-sk { animation: none; } .nq button { transition: none; } }
`;
