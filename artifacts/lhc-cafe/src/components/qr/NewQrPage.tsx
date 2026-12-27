// The QR page's new look (owner, 2026-12-13; the default for every guest, lib/qrLook.ts). Presentation only: every action
// calls the page's own handlers (ordering, requests, loyalty, events), so the logic, the API and the data are the same as
// the old look. Every guest-facing word is in lib/qrStrings.ts.
//
// Readability redesign (branch qr-readability, 2026-12-27; docs/ui-audit.md "The guests' QR page audit"). Light only, as
// guests always get: lime-plaster page, white solid cards, carved-wood espresso for text, bands and the main buttons, brass
// for decoration. One main thing per screen in an espresso band at the top (the menu's photo hero, the guest's points, the
// event, the bill), then the action. Type in rem on 14/16/20/24/32/40 (body 16, nothing under 14, line height 1.5),
// spacing on an 8 px grid (the --s tokens), taps 44 px or more. Glow and glass are decoration only: no text ever sits on
// them, a photo or a see-through panel; text panels are solid. Checked by tests/ui/guest-audit.mjs against the worst pixel
// behind every line of text, also in sunlight.
import { useState, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { Plus, Minus, Search, X, UtensilsCrossed, Clock, Gift, PartyPopper, Bell, ReceiptText, Lock, CheckCircle2, ChevronUp, ChevronLeft, ChevronRight, ChevronDown, Play, Coffee } from "lucide-react";
import { QR_TEXT as T, eventStepsOr } from "@/lib/qrStrings";

const MAXW = 480;
const rs = (n: number) => `Rs. ${Math.round(n).toLocaleString("en-IN")}`;
type Tab = "menu" | "myorder" | "loyalty" | "events";
export type QrToast = { text: string; retry?: () => void };
export type QrWelcome = { open: boolean; close: () => void; tiers: any[]; rsPerPoint: number | null; events: any; goLoyalty: () => void; goEvents: () => void };

// The menu's hero photo: two WebP sizes in public/qr (made by scripts/make-qr-hero.mjs from any photo, about 100-150 kB
// at 1600 px). Missing or broken, the hero shows its drawn espresso background instead; the layout is the same either way.
const HERO = { small: "/qr/hero-800.webp", large: "/qr/hero-1600.webp", w: 1600, h: 900 };
// the two fonts are cut to what this look uses: Cormorant 600 (headings, 24 px and up) and DM Sans 400-700 (one variable
// file). display=optional: a font that is not there within about 100 ms is not swapped in later, so text never jumps
// (no layout shift on slow mobile data); the system font is used for that visit and the cached font from the next one.
const FONTS = "https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@600&family=DM+Sans:wght@400..700&display=optional";

// a quiet Newari lattice (the carved-window grid): the header mark and the bands' corner decoration
const Lattice = ({ size = 40, className }: { size?: number; className?: string }) => (
  <svg width={size} height={size * 28 / 64} viewBox="0 0 64 28" aria-hidden className={className}>
    <g fill="none" stroke="currentColor" strokeWidth="1.4">
      <path d="M2 26 V10 Q32 -4 62 10 V26" /><path d="M10 26 V14 Q32 4 54 14 V26" />
      {[16, 24, 32, 40, 48].map(x => <path key={x} d={`M${x} 26 V18`} />)}<path d="M10 20 H54" />
    </g>
  </svg>
);

// an espresso band: the screen's one main thing. The glow, the glass and the lattice sit in the top corner, never under text.
function Band({ children, label }: { children: ReactNode; label?: string }) {
  return <section className="nq-band" aria-label={label}>
    <div className="nq-band-deco" aria-hidden><span className="nq-glow" /><span className="nq-glass" /><Lattice size={96} className="nq-band-lattice" /></div>
    <div className="nq-wrap nq-band-body"><span className="nq-band-space" aria-hidden />{children}</div>
    <div className="nq-fringe" aria-hidden />
  </section>;
}

// the menu's hero: the photo at a fixed 16:9 (no layout shift), a scrim into a solid panel that carries the words
function Hero({ title, sub }: { title: string; sub: string }) {
  const [failed, setFailed] = useState(false);
  return <section className="nq-hero" aria-label={title}>
    <div className="nq-hero-media" aria-hidden>
      <span className="nq-glow nq-hero-glow" />
      {!failed && <img src={HERO.large} srcSet={`${HERO.small} 800w, ${HERO.large} 1600w`} sizes="100vw" width={HERO.w} height={HERO.h} alt="" decoding="async" fetchPriority="high" onError={() => setFailed(true)} />}
      <span className="nq-scrim" />
    </div>
    <div className="nq-hero-panel"><div className="nq-wrap"><h1 className="nq-display">{title}</h1><p className="nq-on-dark-2">{sub}</p></div></div>
    <div className="nq-fringe" aria-hidden />
  </section>;
}

export function NewQrPage({ q, head, welcome, toast, onToast }: { q: any; head: ReactNode; welcome: QrWelcome; toast: QrToast | null; onToast: (t: QrToast | null) => void }) {
  const [helpOpen, setHelpOpen] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  useEffect(() => { if (!toast || toast.retry) return; const t = setTimeout(() => onToast(null), 5000); return () => clearTimeout(t); }, [toast]);
  const shell = (body: ReactNode) => <>{head}<link rel="stylesheet" href={FONTS} /><style>{CSS}</style><div className="nq">{body}</div></>;

  if (q.sessionState === "offline" || q.sessionState === "expired") {
    const off = q.sessionState === "offline";
    return shell(<div className="nq-center">
      <Lattice size={72} className="nq-brass" /><h1 className="nq-h1">{off ? T.status.offlineTitle : T.status.expiredTitle}</h1>
      <p className="nq-muted nq-measure">{off ? T.status.offline : T.status.expired}</p>
      {off && <button className="nq-btn nq-btn-primary" onClick={q.retry}>{T.status.retry}</button>}
    </div>);
  }
  if (q.isSuccess) return shell(<div className="nq-center">
    <CheckCircle2 size={48} className="nq-brass-ink" aria-hidden /><h1 className="nq-display nq-ink">{T.sent.title}</h1>
    <p className="nq-muted">{T.sent.sub(q.tableLabel, q.orderId)}</p>
    <button className="nq-btn nq-btn-primary" onClick={() => { q.setIsSuccess(false); q.switchTab("myorder"); }}>{T.sent.track}</button>
  </div>);

  const loading = q.sessionState === "loading" || q.menuLoading;
  const tabs: [Tab, string, any][] = [["menu", T.tabs.menu, UtensilsCrossed], ["myorder", T.tabs.myorder, Clock], ["loyalty", T.tabs.loyalty, Gift], ...(q.events.rewards.length ? [["events", T.tabs.events, PartyPopper] as [Tab, string, any]] : [])];
  const active: Tab = q.activeTab;
  const liveOrders = (q.myOrders as any[]).filter(o => !["completed", "cancelled"].includes(o.orderStatus)).length;
  return shell(<>
    <header className="nq-bar">
      <div className="nq-wrap nq-bar-row">
        <Lattice size={40} className="nq-brass" />
        <p className="nq-bar-title">{loading ? "…" : q.tableLabel}</p>
        <button className="nq-btn nq-btn-quiet nq-btn-sm" aria-label={T.order.help} aria-expanded={helpOpen} onClick={() => setHelpOpen(o => !o)}><Bell size={20} aria-hidden />{T.order.helpShort}</button>
      </div>
      {helpOpen && <div className="nq-wrap nq-help nq-pair">
        <button className="nq-btn nq-btn-primary" disabled={!!q.requestSending} onClick={() => { setHelpOpen(false); q.sendRequest("waiter"); }}>{q.requestSending === "waiter" ? T.order.sendingReq : T.order.callWaiter}</button>
        <button className="nq-btn nq-btn-quiet" disabled={!!q.requestSending} onClick={() => { setHelpOpen(false); q.sendRequest("bill"); }}>{q.requestSending === "bill" ? T.order.sendingReq : T.order.askBill}</button>
      </div>}
    </header>

    <main key={active} className="nq-main" style={{ paddingBottom: q.cart.length ? "10rem" : "6rem" }}>
      {active === "menu" && <MenuTab q={q} loading={loading} />}
      {active === "myorder" && <OrderTab q={q} />}
      {active === "loyalty" && <LoyaltyTab q={q} />}
      {active === "events" && <EventsTab q={q} />}
    </main>

    {q.cart.length > 0 && !cartOpen && <div className="nq-dock">
      <button onClick={() => setCartOpen(true)} className="nq-btn nq-btn-primary nq-cartbar">
        <span className="nq-row nq-gap-1"><ChevronUp size={20} aria-hidden />{T.cart.view(q.totalItems)}</span><span className="nq-num">{rs(q.subtotal)}{q.vatInfo?.active && <span className="nq-cartbar-vat">{T.menu.vatExtra(q.vatInfo.rate ?? 13)}</span>}</span>
      </button>
    </div>}
    {cartOpen && q.cart.length > 0 && <CartSheet q={q} onClose={() => setCartOpen(false)} />}

    {toast && <div role="status" aria-live="polite" className="nq-dock nq-toast-dock" style={{ bottom: q.cart.length ? "9rem" : "5.5rem" }}>
      <button onClick={() => { const r = toast.retry; onToast(null); r?.(); }} className={`nq-toast${toast.retry ? " nq-toast-bad" : ""}`}>{toast.text}</button>
    </div>}

    {q.eventsReady && <nav aria-label="QR page" className="nq-nav">
      <div className="nq-wrap nq-nav-row">
        {tabs.map(([k, l, Icon]) => <button key={k} aria-current={active === k ? "page" : undefined} onClick={() => q.switchTab(k)} className="nq-tab">
          <span className="nq-tab-icon"><Icon size={24} strokeWidth={active === k ? 2.2 : 1.8} aria-hidden /></span>
          <span>{l}</span>
          {k === "myorder" && liveOrders > 0 && <span className="nq-tab-badge">{liveOrders}</span>}
        </button>)}
      </div>
    </nav>}
    {welcome.open && <Welcome w={welcome} />}
  </>);
}

// ── Menu (owner, 2026-12-13): category first. Landing: the hero, search (the whole menu), Popular (bestsellers), a grid
// of category cards. A category shows only its items under a sticky "← All categories · <name>"; the phone's Back and
// swipe-back return to the landing page through the browser history (a history entry per opened category, never leaving
// the app); the last category is remembered for the browser session; "Next: <category> →" at the end. ──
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
  // the hero needs no data, so it is drawn while the menu loads and the menu fills in under it (no layout shift)
  if (loading) return <div><Hero title={T.brand} sub={T.menu.footer} /><div key="loading" className="nq-wrap nq-pad-top-1" aria-busy="true" aria-label={T.status.loading}>
    <div className="nq-sk" style={{ height: "3rem", borderRadius: 12, marginBottom: "1rem" }} />
    <div className="nq-row nq-gap-2" style={{ marginBottom: "1.5rem", overflow: "hidden" }}>{[0, 1, 2].map(i => <div key={i} className="nq-sk" style={{ width: "10rem", height: "12rem", borderRadius: 16, flexShrink: 0 }} />)}</div>
    <div className="nq-grid2">{[0, 1, 2, 3].map(i => <div key={i} className="nq-sk" style={{ height: "10rem", borderRadius: 16 }} />)}</div>
    <p className="nq-muted nq-c" style={{ marginTop: "1rem" }}>{T.status.loading}</p>
  </div></div>;
  if (!cats.length) return <div className="nq-wrap"><p className="nq-muted nq-c nq-pad-top">{T.menu.empty}</p></div>;
  const sortItems = (items: any[]) => [...items].sort((a, b) => Number(!!b.isBestseller) - Number(!!a.isBestseller) || a.name.localeCompare(b.name));
  const open = nav.cat != null ? cats.find(c => c.id === nav.cat) : null;

  if (open) {
    const idx = cats.indexOf(open), nextCat = cats[idx + 1];
    return <div>
      <div className="nq-sticky">
        <div className="nq-wrap">
          <button onClick={nav.back} className="nq-back">
            <ChevronLeft size={24} aria-hidden className="nq-brass-ink" />
            <span className="nq-back-all">{T.menu.allCategories}</span>
            <span aria-hidden className="nq-muted">·</span>
            <span className="nq-back-name">{open.name}</span>
          </button>
        </div>
      </div>
      <div className="nq-wrap nq-stack-2 nq-pad-top-1">{sortItems(open.items).map(i => <ItemCard key={i.id} i={i} q={q} />)}</div>
      {nextCat && <div className="nq-wrap"><button onClick={() => nav.next(nextCat.id)} className="nq-btn nq-btn-quiet nq-btn-block" style={{ marginTop: "1.5rem" }}>{T.menu.next(nextCat.name)}<ChevronRight size={20} aria-hidden /></button></div>}
    </div>;
  }

  const t = term.trim().toLowerCase();
  const results = t ? cats.flatMap(c => sortItems(c.items.filter((i: any) => i.name.toLowerCase().includes(t) || (i.description ?? "").toLowerCase().includes(t))).map((i: any) => ({ i, cat: c.name }))) : [];
  const popular = cats.flatMap(c => c.items).filter((i: any) => i.isBestseller);
  return <div>
    {!t && <Hero title={T.brand} sub={T.menu.footer} />}
    <div className="nq-sticky nq-sticky-search">
      <div className="nq-wrap nq-search">
        <Search size={20} aria-hidden className="nq-search-icon" />
        <input aria-label={T.menu.search} placeholder={T.menu.search} value={term} onChange={e => setTerm(e.target.value)} className="nq-input nq-search-input" />
        {term && <button aria-label={T.menu.searchClear} onClick={() => setTerm("")} className="nq-icon-btn nq-search-clear"><X size={20} aria-hidden /></button>}
      </div>
    </div>
    {t ? <section className="nq-wrap" aria-label={T.menu.results(results.length)}>
      <p role="status" className="nq-muted" style={{ margin: "0.5rem 0 1rem" }}>{results.length ? T.menu.results(results.length) : T.menu.noResults(term.trim())}</p>
      <div className="nq-stack-2">{results.map(r => <ItemCard key={r.i.id} i={r.i} q={q} label={r.cat} />)}</div>
    </section> : <>
      {popular.length > 0 && <section aria-label={T.menu.popular} className="nq-section">
        <h2 className="nq-wrap nq-h2">{T.menu.popular}</h2>
        <div className="nq-rail">
          {popular.map((i: any) => { const n = q.cartQty(i.id); return <div key={i.id} className="nq-card nq-pop">
            {i.imageUrl ? <img src={i.imageUrl} alt="" loading="lazy" decoding="async" width={320} height={208} className="nq-pop-img" /> : <div aria-hidden className="nq-pop-img nq-ph"><UtensilsCrossed size={32} /></div>}
            <div className="nq-pop-body">
              <p className="nq-pop-name">{i.name}</p>
              <div className="nq-row nq-between">
                <span className="nq-price">{rs(Number(i.price))}</span>
                <button aria-label={n ? T.menu.more(i.name) : T.menu.add(i.name)} onClick={() => q.addToCart(i)} className="nq-add nq-add-sm">
                  <Plus size={20} aria-hidden />{n > 0 && <span className="nq-add-count">{n}</span>}
                </button>
              </div>
            </div>
          </div>; })}
        </div>
      </section>}
      <section aria-label={T.menu.categories} className="nq-section nq-wrap">
        <h2 className="nq-h2">{T.menu.categories}</h2>
        <div className="nq-grid2">
          {cats.map(c => { const photo = c.items.find((i: any) => i.imageUrl)?.imageUrl; const Icon = /coffee|tea|drink|beverage|juice|shake/i.test(c.name) ? Coffee : UtensilsCrossed;
            return <button key={c.id} onClick={() => nav.open(c.id)} className="nq-card nq-cat">
              {photo ? <img src={photo} alt="" loading="lazy" decoding="async" width={320} height={192} className="nq-cat-img" /> : <span aria-hidden className="nq-cat-img nq-ph"><Icon size={32} /></span>}
              <span className="nq-cat-name">{c.name}</span>
              <span className="nq-cat-count">{T.menu.itemCount(c.items.length)}</span>
            </button>; })}
        </div>
      </section>
    </>}
  </div>;
}

// a dish: photo on top, price, the + that becomes a stepper; tap the text for the full description, the video and the note
function ItemCard({ i, q, label }: { i: any; q: any; label?: string }) {
  const n = q.cartQty(i.id), open = !!q.expandedItems[i.id], video = !!q.videoExpandedItems[i.id];
  const hasMore = !!i.description || !!i.videoUrl || n > 0;
  const DishMedia = q.DishMedia;
  return <article className="nq-card nq-item">
    {i.imageUrl && <img src={i.imageUrl} alt="" loading="lazy" decoding="async" width={800} height={500} className="nq-item-img" />}
    <div className="nq-item-body">
      <div className="nq-grow">
        {label && <p className="nq-label">{label}</p>}
        {i.isBestseller && <span className="nq-badge">{T.menu.bestseller}</span>}
        <h3 className="nq-item-name">{i.name}</h3>
        {i.description && <p className={`nq-muted nq-item-desc${open ? "" : " nq-clamp2"}`}>{i.description}</p>}
        <p className="nq-item-price"><span className="nq-num">{rs(Number(i.price))}</span>{q.vatInfo?.active && <span className="nq-vat">{T.menu.vatExtra(q.vatInfo.rate ?? 13)}</span>}</p>
      </div>
      {n === 0 ? <button aria-label={T.menu.add(i.name)} onClick={() => q.addToCart(i)} className="nq-add"><Plus size={24} aria-hidden /></button>
        : <Stepper name={i.name} n={n} onLess={() => q.updateQty(i.id, -1)} onMore={() => q.updateQty(i.id, 1)} />}
    </div>
    {hasMore && <button aria-expanded={open} onClick={() => q.toggleExpand(i.id)} className="nq-more">
      {open ? T.menu.hideDetails : i.videoUrl ? T.menu.watch : n > 0 ? T.menu.noteToggle : T.menu.details}<ChevronDown size={20} aria-hidden className={open ? "nq-flip" : undefined} />
    </button>}
    {open && <div className="nq-item-extra">
      {i.videoUrl && <>
        <button aria-expanded={video} onClick={() => q.toggleVideoExpand(i.id)} className="nq-btn nq-btn-quiet"><Play size={20} aria-hidden />{video ? T.menu.hideVideo : T.menu.watch}</button>
        {video && <div className="nq-video">{/* the player's mute button stays inside this frame, under the order sheet */}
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
  if (draft === undefined && saved) return <div className="nq-note-saved">
    <CheckCircle2 size={20} aria-hidden className="nq-ok" />
    <span className="nq-grow nq-anywhere">{T.menu.noteSaved(saved)}</span>
    <button className="nq-btn nq-btn-quiet nq-btn-sm" onClick={() => q.setNoteDrafts((p: any) => ({ ...p, [id]: saved }))}>{T.menu.noteEdit}</button>
    <button className="nq-btn nq-btn-text nq-btn-sm" onClick={() => q.updateItemNote(id, "")}>{T.menu.noteRemove}</button>
  </div>;
  return <div>
    <div className="nq-row nq-gap-1">
      <input aria-label={T.menu.note} placeholder={T.menu.notePlaceholder} value={draft ?? ""} onChange={e => { const v = e.target.value; q.setNoteDrafts((p: any) => ({ ...p, [id]: v })); }}
        onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); q.attachItemNote(id); } }} className="nq-input" />
      <button className="nq-btn nq-btn-primary nq-btn-sm" disabled={!(draft ?? "").trim()} onClick={() => q.attachItemNote(id)}>{T.menu.noteSave}</button>
    </div>
    {(draft ?? "").trim() && <p className="nq-small nq-muted" style={{ marginTop: "0.5rem" }}>{T.menu.noteHint}</p>}
  </div>;
}

const Stepper = ({ name, n, onLess, onMore }: { name: string; n: number; onLess: () => void; onMore: () => void }) => (
  <div className="nq-stepper">
    <button aria-label={T.menu.less(name)} onClick={onLess} className="nq-step"><Minus size={20} aria-hidden /></button>
    <span aria-live="polite" className="nq-step-n">{n}</span>
    <button aria-label={T.menu.more(name)} onClick={onMore} className="nq-step nq-step-more"><Plus size={20} aria-hidden /></button>
  </div>
);

// the Esc key closes a sheet or popup; the popup itself gets the focus (read first), and it goes back where it was on close
function useSheetFocus(onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); before?.focus?.({ preventScroll: true }); };
  }, []);
  return ref;
}

// ── the order sheet: items, the whole-order note, Send ──
function CartSheet({ q, onClose }: { q: any; onClose: () => void }) {
  const draft = q.orderNoteDraft;
  const ref = useSheetFocus(onClose);
  return <div role="dialog" aria-modal="true" aria-label={T.cart.title} className="nq-veil nq-veil-sheet" onClick={onClose}>
    <div ref={ref} tabIndex={-1} onClick={e => e.stopPropagation()} className="nq-sheet">
      <div className="nq-row nq-between">
        <h2 className="nq-h2" style={{ margin: 0 }}>{T.cart.title}</h2>
        <button aria-label={T.cart.close} onClick={onClose} className="nq-icon-btn"><X size={24} aria-hidden /></button>
      </div>
      {q.cart.map((c: any) => <div key={c.id} className="nq-line">
        <div className="nq-row nq-gap-2">
          <div className="nq-grow"><p className="nq-line-name">{c.name}</p><p className="nq-small nq-muted nq-num">{rs(c.price * c.quantity)}</p></div>
          <Stepper name={c.name} n={c.quantity} onLess={() => q.updateQty(c.id, -1)} onMore={() => q.updateQty(c.id, 1)} />
        </div>
        <div style={{ marginTop: "0.5rem" }}><ItemNote q={q} id={c.id} /></div>
      </div>)}
      <div style={{ marginTop: "1rem" }}>
        {draft === null && q.notes ? <div className="nq-note-saved">
          <span className="nq-grow nq-anywhere">{T.cart.noteSaved(q.notes)}</span>
          <button className="nq-btn nq-btn-quiet nq-btn-sm" onClick={() => q.setOrderNoteDraft(q.notes)}>{T.cart.noteEdit}</button>
          <button className="nq-btn nq-btn-text nq-btn-sm" onClick={() => q.setNotes("")}>{T.cart.noteRemove}</button>
        </div> : <div className="nq-row nq-gap-1">
          <input aria-label={T.cart.note} placeholder={T.cart.note} value={draft ?? ""} onChange={e => q.setOrderNoteDraft(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); q.attachOrderNote(); } }} className="nq-input" />
          <button className="nq-btn nq-btn-quiet nq-btn-sm" disabled={!(draft ?? "").trim()} onClick={q.attachOrderNote}>{T.cart.noteSave}</button>
        </div>}
      </div>
      <div className="nq-row nq-between nq-total">
        <span className="nq-muted">{T.cart.total}</span>
        <span className="nq-total-n nq-num">{rs(q.subtotal)}{q.vatInfo?.active && <span className="nq-vat">{T.menu.vatExtra(q.vatInfo.rate ?? 13)}</span>}</span>
      </div>
      <button className="nq-btn nq-btn-primary nq-btn-block nq-btn-lg" disabled={q.isSubmitting} onClick={q.placeOrder}>{q.isSubmitting ? T.cart.sending : T.cart.send}</button>
    </div>
  </div>;
}

// ── My order: the bill in the band, help close at hand, then a 4-step status per order with the current step large ──
const STEP: Record<string, number> = { pending: 0, preparing: 1, ready: 2, served: 3, completed: 3 };
function OrderTab({ q }: { q: any }) {
  const orders = (q.myOrders as any[]).slice().sort((a, b) => b.id - a.id);
  const live = orders.filter(o => o.orderStatus !== "cancelled");
  const total = live.reduce((t, o) => t + Number(o.totalAmount), 0);
  return <div>
    <Band label={T.order.title}>
      <h1 className="nq-h1 nq-on-dark">{T.order.title}</h1>
      {orders.length > 0 && <p className="nq-band-figure"><span className="nq-on-dark-2 nq-block">{T.order.total}</span><span className="nq-figure nq-num">{rs(total)}</span></p>}
    </Band>
    <div className="nq-wrap">
      {!orders.length ? <div className="nq-card nq-empty">
        <p className="nq-muted">{T.order.none}</p>
        <button className="nq-btn nq-btn-primary" onClick={() => q.switchTab("menu")}>{T.order.toMenu}</button>
      </div> : <>
        <div className="nq-pair nq-section-tight">
          <button className="nq-btn nq-btn-primary" disabled={!!q.requestSending} onClick={() => q.sendRequest("waiter")}><Bell size={20} aria-hidden />{q.requestSending === "waiter" ? T.order.sendingReq : T.order.callWaiter}</button>
          <button className="nq-btn nq-btn-quiet" disabled={!!q.requestSending} onClick={() => q.sendRequest("bill")}><ReceiptText size={20} aria-hidden />{q.requestSending === "bill" ? T.order.sendingReq : T.order.askBill}</button>
        </div>
        {orders.map(o => {
          const cancelled = o.orderStatus === "cancelled", at = STEP[o.orderStatus] ?? 0;
          return <section key={o.id} aria-label={`#${o.id}`} className={`nq-card nq-order${cancelled ? " nq-order-bad" : ""}`}>
            <div className="nq-row nq-between nq-small"><span className="nq-muted nq-num">#{o.id}</span><span className={o.paymentStatus === "paid" ? "nq-ok" : "nq-muted"}>{o.paymentStatus === "paid" ? T.order.paid : T.order.unpaid}</span></div>
            {cancelled ? <p className="nq-h2 nq-bad" style={{ margin: "0.5rem 0 0" }}>{T.order.cancelled}</p> : <>
              <p className="nq-h2" style={{ margin: "0.5rem 0 0" }} aria-live="polite">{T.order.stepNow(T.order.steps[at])}</p>
              <ol className="nq-steps">
                {T.order.steps.map((s, k) => <li key={s} aria-current={k === at ? "step" : undefined} className={k <= at ? "nq-step-done" : undefined}>
                  <span className="nq-steps-bar" aria-hidden /><span className="nq-steps-label">{s}</span>
                </li>)}
              </ol>
            </>}
            <ul className="nq-order-items">{o.items.map((it: any) => <li key={it.id}>
              <span className="nq-row nq-between"><span>{it.quantity} × {it.menuItemName}</span><span className="nq-muted nq-num">{rs(Number(it.subtotal))}</span></span>
              {it.notes && <span className="nq-small nq-brass-ink nq-note-line">↳ {it.notes}</span>}
            </li>)}</ul>
          </section>;
        })}
      </>}
    </div>
  </div>;
}

// ── Loyalty: the guest's points in the band, the reward ready to claim right under it, then every reward; sign in by
// phone then code (the server's levels) ──
function LoyaltyTab({ q }: { q: any }) {
  const L = q.loyalty, c = L.customer;
  const tiers: any[] = [...L.tiers].sort((a, b) => a.pointsRequired - b.pointsRequired);
  if (!c) return <div>
    <Band label={T.loyalty.title}>
      <h1 className="nq-h1 nq-on-dark">{T.loyalty.title}</h1>
      {L.rsPerPoint != null && <p className="nq-on-dark-2 nq-band-line">{T.loyalty.rule(L.rsPerPoint)}</p>}
    </Band>
    <div className="nq-wrap"><SignIn L={L} />
      {tiers.length > 0 && <section className="nq-section" aria-label={T.loyalty.rewardsTitle}>
        <h2 className="nq-h3">{T.loyalty.rewardsTitle}</h2>
        <ul className="nq-stack-1">{tiers.map(t => <li key={t.level} className="nq-card nq-tier">
          <span className="nq-tier-pts nq-num">{t.pointsRequired}<span>{T.loyalty.points}</span></span>
          <span className="nq-grow"><span className="nq-small nq-muted nq-block">{t.name}</span><span className="nq-tier-reward">{t.reward}</span></span>
        </li>)}</ul>
      </section>}
    </div>
  </div>;
  const next = tiers.find(t => c.totalPoints < t.pointsRequired);
  const prev = [...tiers].reverse().find(t => c.totalPoints >= t.pointsRequired);
  const from = prev?.pointsRequired ?? 0, pct = next ? Math.max(0, Math.min(1, (c.totalPoints - from) / (next.pointsRequired - from))) : 1;
  const textOf = (t: any) => (c.loopNumber ?? 1) >= 2 && t.resetsCycle && t.repeatReward ? t.repeatReward : t.reward;
  const ready = tiers.filter(t => c.totalPoints >= t.pointsRequired && !L.redeemedLevels.includes(t.level));
  const toNext = next ? T.loyalty.toNext(next.pointsRequired - c.totalPoints, next.name) : T.loyalty.allReached;
  return <div>
    <Band label={T.loyalty.title}>
      <p className="nq-on-dark-2">{c.name}</p>
      <p className="nq-points"><span className="nq-points-n nq-num">{c.totalPoints}</span><span className="nq-points-u">{T.loyalty.points}</span></p>
      <div className="nq-meter" role="img" aria-label={toNext}><span style={{ transform: `scaleX(${pct})` }} /></div>
      <p className="nq-on-dark nq-strong">{toNext}</p>
      {L.rsPerPoint != null && <p className="nq-on-dark-2" style={{ marginTop: "0.5rem" }}>{T.loyalty.rule(L.rsPerPoint)}</p>}
    </Band>
    <div className="nq-wrap">
      {ready.length > 0 && <section className="nq-section" aria-label={T.loyalty.readyTitle}>
        <h2 className="nq-h3">{T.loyalty.readyTitle}</h2>
        <div className="nq-stack-1">{ready.map(t => <div key={t.level} className="nq-card nq-ready">
          <p className="nq-small nq-brass-ink nq-strong">{T.loyalty.levelPoints(t.name, t.pointsRequired)}</p>
          <p className="nq-ready-reward">{textOf(t)}</p>
          <button className="nq-btn nq-btn-primary nq-btn-block" disabled={L.redeemLoading} onClick={() => L.handleRedeem(t.level)}>{T.loyalty.claim}</button>
        </div>)}</div>
      </section>}
      {!tiers.length && <p className="nq-muted nq-section">{T.loyalty.noRewards}</p>}
      {tiers.length > 0 && <section className="nq-section" aria-label={T.loyalty.allTitle}>
        <h2 className="nq-h3">{T.loyalty.allTitle}</h2>
        <ul className="nq-stack-1">{tiers.map(t => {
          const unlocked = c.totalPoints >= t.pointsRequired, claimed = L.redeemedLevels.includes(t.level);
          return <li key={t.level} className={`nq-card nq-tier${unlocked && !claimed ? " nq-tier-on" : ""}`}>
            <span className={`nq-tier-icon${claimed ? " nq-ok" : unlocked ? " nq-brass-ink" : " nq-muted"}`} aria-hidden>{claimed ? <CheckCircle2 size={24} /> : unlocked ? <Gift size={24} /> : <Lock size={24} />}</span>
            <span className="nq-grow">
              <span className="nq-small nq-muted nq-block">{T.loyalty.levelPoints(t.name, t.pointsRequired)} · <span className={claimed ? "nq-ok" : unlocked ? "nq-brass-ink" : undefined}>{claimed ? T.loyalty.claimed : unlocked ? T.loyalty.unlocked : T.loyalty.locked}</span></span>
              <span className="nq-tier-reward">{textOf(t)}</span>
              {!unlocked && <span className="nq-small nq-muted nq-block">{T.loyalty.away(t.pointsRequired - c.totalPoints)}</span>}
            </span>
          </li>;
        })}</ul>
      </section>}
      <button className="nq-btn nq-btn-text" style={{ marginTop: "1.5rem" }} onClick={L.reset}>{T.loyalty.notYou}</button>
    </div>
  </div>;
}

function SignIn({ L }: { L: any }) {
  const err = (t: string, id: string) => t ? <p id={id} role="alert" className="nq-bad">{t}</p> : null;
  if (L.mode === "signup") return <div className="nq-card nq-form">
    <h2 className="nq-h3">{T.loyalty.joinTitle}</h2>
    <div><label className="nq-field-label" htmlFor="nq-sn">{T.loyalty.name}</label><input id="nq-sn" className="nq-input" autoComplete="name" value={L.signup.name} onChange={e => L.setSignup({ ...L.signup, name: e.target.value })} /></div>
    <div><label className="nq-field-label" htmlFor="nq-sp">{T.loyalty.phone}</label><div className="nq-row nq-gap-1">
      <select aria-label={T.loyalty.country} className="nq-input nq-cc" value={L.signup.countryCode} onChange={e => L.setSignup({ ...L.signup, countryCode: e.target.value })}>{L.countries.map((k: any) => <option key={k.code} value={k.code}>{k.code}</option>)}</select>
      <input id="nq-sp" className="nq-input" inputMode="tel" autoComplete="tel-national" value={L.signup.phone} onChange={e => L.setSignup({ ...L.signup, phone: e.target.value })} /></div></div>
    <div><label className="nq-field-label" htmlFor="nq-se">{T.loyalty.email}</label><input id="nq-se" className="nq-input" type="email" inputMode="email" autoComplete="email" value={L.signup.email} onChange={e => L.setSignup({ ...L.signup, email: e.target.value })} aria-describedby={L.signupError ? "nq-se-err" : undefined} /></div>
    {err(L.signupError, "nq-se-err")}
    <button className="nq-btn nq-btn-primary" disabled={L.signupLoading} onClick={L.doSignup}>{L.signupLoading ? "…" : T.loyalty.joinNow}</button>
    <button className="nq-btn nq-btn-quiet" onClick={() => { L.setMode("main"); L.setSignupError(""); }}>{T.loyalty.back}</button>
  </div>;
  if (L.step === "verify") return <div className="nq-card nq-form">
    <div><label className="nq-field-label" htmlFor="nq-otp">{T.loyalty.code}</label><input id="nq-otp" className="nq-input nq-otp" inputMode="numeric" autoComplete="one-time-code" value={L.otp} onChange={e => L.setOtp(e.target.value.replace(/\D/g, ""))} aria-describedby={L.error ? "nq-otp-err" : undefined} /></div>
    {err(L.error, "nq-otp-err")}
    <button className="nq-btn nq-btn-primary" disabled={L.loading} onClick={L.verifyOtp}>{L.loading ? "…" : T.loyalty.checkCode}</button>
    <button className="nq-btn nq-btn-quiet" onClick={() => { L.setStep("enter"); L.setError(""); }}>{T.loyalty.back}</button>
  </div>;
  return <div className="nq-card nq-form">
    <h2 className="nq-h3">{T.loyalty.signInTitle}</h2>
    <div><label className="nq-field-label" htmlFor="nq-ph">{T.loyalty.phone}</label><div className="nq-row nq-gap-1">
      <select aria-label={T.loyalty.country} className="nq-input nq-cc" value={L.country} onChange={e => L.setCountry(e.target.value)}>{L.countries.map((k: any) => <option key={k.code} value={k.code}>{k.code}</option>)}</select>
      <input id="nq-ph" className="nq-input" inputMode="tel" autoComplete="tel-national" value={L.phone} onChange={e => L.setPhone(e.target.value)} /></div></div>
    <div><label className="nq-field-label" htmlFor="nq-em">{T.loyalty.email}</label><input id="nq-em" className="nq-input" type="email" inputMode="email" autoComplete="email" value={L.email} onChange={e => L.setEmail(e.target.value)} aria-describedby={L.error ? "nq-em-err" : undefined} /></div>
    {err(L.error, "nq-em-err")}
    <button className="nq-btn nq-btn-primary" disabled={L.loading} onClick={L.requestOtp}>{L.loading ? "…" : T.loyalty.sendCode}</button>
    <button className="nq-btn nq-btn-quiet" onClick={() => L.setMode("signup")}>{T.loyalty.join}</button>
  </div>;
}

// ── Events: the event in the band (its top reward), then how to take part (the admin's steps, else the built-in three),
// then the Reel and Post rewards, then the rules (all from the server) ──
function EventsTab({ q }: { q: any }) {
  const ev = q.events;
  const unitOf = (kind: string) => kind === "reel" ? T.events.views : T.events.likes;
  const top = [...ev.rewards].sort((a: any, b: any) => b.threshold - a.threshold)[0];
  const group = (kind: string, title: string) => {
    const list = ev.rewards.filter((r: any) => r.kind === kind).sort((a: any, b: any) => a.threshold - b.threshold);
    return list.length ? <section className="nq-section" aria-label={title}>
      <h2 className="nq-h3">{title}</h2>
      <ul className="nq-stack-1">{list.map((r: any) => <li key={`${r.kind}${r.threshold}`} className="nq-card nq-tier">
        <span className="nq-tier-pts nq-num">{r.threshold.toLocaleString("en-IN")}<span>{unitOf(kind)}</span></span>
        <span className="nq-tier-reward nq-grow">{r.name}</span>
      </li>)}</ul>
    </section> : null;
  };
  return <div>
    <Band label={T.events.title}>
      {!ev.rewards.length ? <h1 className="nq-h1 nq-on-dark">{T.events.title}</h1> : <>
        <h1 className="nq-h1 nq-on-dark">{T.events.headline}</h1>
        {top && <p className="nq-on-dark-2 nq-band-line">{T.events.top(top.name, top.threshold, unitOf(top.kind))}</p>}
      </>}
    </Band>
    <div className="nq-wrap">
      {!ev.rewards.length ? <p className="nq-muted nq-section">{T.events.none}</p> : <>
        <section className="nq-section" aria-label={T.events.stepsTitle}>
          <h2 className="nq-h3">{T.events.stepsTitle}</h2>
          <ol className="nq-stack-1">{eventStepsOr(ev.steps).map((s, k) => <li key={k} className="nq-card nq-howto">
            <span aria-hidden className="nq-howto-n">{k + 1}</span><span>{s}</span>
          </li>)}</ol>
        </section>
        {group("reel", T.events.reels)}
        {group("post", T.events.posts)}
        {ev.rules && <section className="nq-section nq-card nq-rules" aria-label={T.events.rules}>
          <h2 className="nq-h3">{T.events.rules}</h2>
          <p className="nq-prewrap">{ev.rules}</p>
        </section>}
      </>}
    </div>
  </div>;
}

// ── the welcome popup after the menu loads (Loyalty, then Events while an event reward is active): swipe, the dots or
// the timer (off for reduced motion) change the slide; a tap outside, Esc or "Maybe later" closes it ──
function Welcome({ w }: { w: QrWelcome }) {
  const slides = [
    { key: "loyalty", name: T.tabs.loyalty, icon: Gift, title: T.welcome.loyaltyTitle, cta: T.welcome.loyaltyGo, go: w.goLoyalty,
      body: <>{w.rsPerPoint != null && <p className="nq-muted">{T.welcome.loyaltyRule(w.rsPerPoint)}{w.tiers.length ? ` ${T.welcome.loyaltyMore}` : ""}</p>}
        {w.tiers.length > 0 && <ul className="nq-chips">{w.tiers.map((t: any) => <li key={t.level} className="nq-chip"><span className="nq-strong">{t.name}</span><span className="nq-small nq-muted nq-num">{t.pointsRequired} {T.loyalty.points}</span></li>)}</ul>}</> },
    ...(w.events.rewards.length ? [{ key: "events", name: T.tabs.events, icon: PartyPopper, title: T.events.headline, cta: T.welcome.eventsGo, go: w.goEvents,
      body: <><ol className="nq-welcome-steps">{eventStepsOr(w.events.steps).map((s, k) => <li key={k}>{s}</li>)}</ol>
        <ul className="nq-chips">{w.events.rewards.slice(0, 4).map((r: any) => <li key={`${r.kind}${r.threshold}`} className="nq-chip"><span className="nq-strong">{r.name}</span><span className="nq-small nq-muted nq-num">{r.threshold.toLocaleString("en-IN")} {r.kind === "reel" ? T.events.views : T.events.likes}</span></li>)}</ul></> }] : []),
  ];
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(() => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
  const startX = useRef<number | null>(null);
  const ref = useSheetFocus(w.close);
  // the card is as tall as the slide on screen (not the tallest one), so it fits a small phone
  const slideRefs = useRef<(HTMLDivElement | null)[]>([]);
  const [clipH, setClipH] = useState<number | undefined>(undefined);
  useLayoutEffect(() => { // measured before the first paint, so the card never draws at the wrong height
    const el = slideRefs.current[i]; if (!el) return;
    setClipH(el.offsetHeight);
    const ro = new ResizeObserver(() => setClipH(el.offsetHeight)); ro.observe(el);
    return () => ro.disconnect();
  }, [i]);
  useEffect(() => {
    if (paused || slides.length < 2) return;
    const t = setInterval(() => setI(x => (x + 1) % slides.length), 5000);
    return () => clearInterval(t);
  }, [paused, slides.length]);
  const s = slides[Math.min(i, slides.length - 1)];
  return <div className="nq-veil" onClick={w.close}>
    <div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" aria-roledescription="carousel" aria-label={T.welcome.label} className="nq-welcome" onClick={e => e.stopPropagation()}
      onPointerDown={() => setPaused(true)}
      onTouchStart={e => { setPaused(true); startX.current = e.touches[0].clientX; }}
      onTouchEnd={e => { const x0 = startX.current; startX.current = null; if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0;
        if (Math.abs(dx) > 40) setI(x => (x + (dx < 0 ? 1 : -1) + slides.length) % slides.length); }}>
      <div className="nq-clip" style={{ height: clipH }}>{/* the track is clipped here, so the next slide never shows in the card's padding */}
        <div className="nq-track" style={{ width: `${slides.length * 100}%`, transform: `translateX(-${(100 / slides.length) * i}%)` }}>
          {slides.map((x, k) => { const Icon = x.icon; return <div key={x.key} aria-hidden={k !== i} role="group" aria-roledescription="slide" aria-label={`${k + 1} of ${slides.length}`} ref={el => { slideRefs.current[k] = el; }} className="nq-slide" style={{ width: `${100 / slides.length}%` }}>
            <span className="nq-welcome-icon" aria-hidden><Icon size={28} /></span>
            <h2 className="nq-h2 nq-c" style={{ margin: "0 0 0.5rem" }}>{x.title}</h2>
            {x.body}
          </div>; })}
        </div>
      </div>
      {slides.length > 1 && <div className="nq-dots">
        {slides.map((x, k) => <button key={x.key} aria-label={T.welcome.show(x.name)} aria-current={k === i} onClick={() => { setPaused(true); setI(k); }} className="nq-dot-btn"><span className={`nq-dot${k === i ? " nq-dot-on" : ""}`} /></button>)}
      </div>}
      <button onClick={s.go} className="nq-btn nq-btn-primary nq-btn-block nq-btn-lg">{s.cta}</button>
      <button onClick={w.close} className="nq-btn nq-btn-text nq-btn-block">{T.welcome.later}</button>
    </div>
  </div>;
}

const CSS = `
  html, body { background: #FAF8F4; color-scheme: light; -webkit-text-size-adjust: 100%; }
  .nq {
    /* colour: lime plaster, white cards, carved-wood espresso, brass (decoration), brass ink (accent text) */
    --plaster: #FAF8F4; --card: #FFFFFF; --wood: #26170F; --wood-2: #4F3B2C; --brass: #B87A2E; --brass-ink: #7A4A14;
    --brass-tint: #F4EBDD; --line: #E7DFD3; --field: #8C7A69; --cream: #FBF4E8; --cream-2: #E8DCCB; --ok: #2F6B2F; --bad: #A3341C;
    /* type: 14 / 16 / 20 / 24 / 32 / 40 px in rem, so the phone's text size setting scales it */
    --fs-14: 0.875rem; --fs-16: 1rem; --fs-20: 1.25rem; --fs-24: 1.5rem; --fs-32: 2rem; --fs-40: 2.5rem;
    /* space: an 8 px grid */
    --s-h: 0.25rem; --s-1: 0.5rem; --s-2: 1rem; --s-3: 1.5rem; --s-4: 2rem; --s-5: 2.5rem; --s-6: 3rem; --s-8: 4rem;
    --tap: 2.75rem; --bar: 3.5rem; --r-card: 1rem; --r-ctl: 0.75rem;
    --sans: "DM Sans", "Noto Sans Devanagari", "Kohinoor Devanagari", "Nirmala UI", "Mangal", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
    --serif: "Cormorant Garamond", "Noto Serif Devanagari", "Noto Sans Devanagari", "Kohinoor Devanagari", "Nirmala UI", Georgia, serif;
    --shadow: 0 1px 2px rgba(38,23,15,0.06), 0 4px 12px rgba(38,23,15,0.06);
    min-height: 100vh; background: var(--plaster); color: var(--wood); font-family: var(--sans); font-size: var(--fs-16); line-height: 1.5;
    -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; text-rendering: optimizeLegibility;
  }
  .nq p { text-wrap: pretty; }
  .nq h1, .nq h2, .nq h3 { text-wrap: balance; }
  .nq ::selection { background: var(--brass-tint); color: var(--wood); }
  .nq-wrap { max-width: ${MAXW}px; margin: 0 auto; padding-left: var(--s-2); padding-right: var(--s-2); }
  .nq-main { animation: nq-in 200ms cubic-bezier(.2,.8,.2,1) both; }
  .nq-row { display: flex; align-items: center; }
  .nq-between { justify-content: space-between; gap: var(--s-2); }
  .nq-gap-1 { gap: var(--s-1); } .nq-gap-2 { gap: var(--s-2); }
  .nq-grow { flex: 1; min-width: 0; }
  .nq-block { display: block; }
  .nq-c { text-align: center; }
  .nq-num { font-variant-numeric: lining-nums tabular-nums; }
  .nq-strong { font-weight: 600; }
  .nq-small { font-size: var(--fs-14); line-height: 1.5; }
  .nq-muted { color: var(--wood-2); }
  .nq-ink { color: var(--wood); }
  .nq-brass { color: var(--brass); } .nq-brass-ink { color: var(--brass-ink); }
  .nq-ok { color: var(--ok); } .nq-bad { color: var(--bad); }
  .nq-anywhere { overflow-wrap: anywhere; }
  .nq-prewrap { white-space: pre-line; }
  .nq-measure { max-width: 22rem; }
  .nq-stack-1 { display: grid; gap: var(--s-1); list-style: none; }
  .nq-stack-2 { display: grid; gap: var(--s-2); }
  .nq-grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: var(--s-2); }
  .nq-section { margin-top: var(--s-4); }
  .nq-section-tight { margin-top: var(--s-3); }
  .nq-pad-top { padding-top: var(--s-3); } .nq-pad-top-1 { padding-top: var(--s-2); }

  /* type roles: Cormorant only at 24 px and up (it is thin below that), with lining figures; the rest DM Sans */
  .nq-display { font-family: var(--serif); font-weight: 600; font-size: var(--fs-40); line-height: 1.15; font-variant-numeric: lining-nums; }
  .nq-h1 { font-family: var(--serif); font-weight: 600; font-size: var(--fs-32); line-height: 1.2; font-variant-numeric: lining-nums; }
  .nq-h2 { font-family: var(--serif); font-weight: 600; font-size: var(--fs-24); line-height: 1.25; margin: 0 0 var(--s-2); font-variant-numeric: lining-nums; }
  .nq-h3 { font-size: var(--fs-20); font-weight: 700; line-height: 1.3; margin: 0 0 var(--s-2); }
  .nq-label { font-size: var(--fs-14); font-weight: 600; color: var(--brass-ink); margin-bottom: var(--s-h); }

  /* the top bar: the table, and Help */
  .nq-bar { position: sticky; top: 0; z-index: 30; height: var(--bar); background: var(--card); border-bottom: 1px solid var(--line); box-sizing: border-box; }
  .nq-bar-row { height: 100%; display: flex; align-items: center; gap: var(--s-2); }
  .nq-bar-title { flex: 1; min-width: 0; font-size: var(--fs-20); font-weight: 700; line-height: 1.25; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .nq-help { padding-top: var(--s-1); padding-bottom: var(--s-2); background: var(--card); border-bottom: 1px solid var(--line); }
  /* two buttons side by side when both fit on one line each, else one above the other */
  .nq-pair { display: flex; flex-wrap: wrap; gap: var(--s-1); }
  .nq-pair > .nq-btn { flex: 1 1 11.5rem; }

  /* bands and the hero: solid espresso under every word; glow and glass only in the empty top corner */
  .nq-band, .nq-hero { position: relative; background: var(--wood); color: var(--cream); isolation: isolate; }
  .nq-band, .nq-hero { margin-bottom: 0.75rem; } /* room for the fringe, so nothing after covers it */
  .nq-band-body { position: relative; padding-top: var(--s-4); padding-bottom: var(--s-4); }
  .nq-band-body::after { content: ""; display: table; clear: both; }
  /* the decoration's corner is kept free of text: words flow around this empty float */
  .nq-band-space { float: right; width: 6.5rem; height: 4.5rem; margin: calc(-1 * var(--s-2)) calc(-1 * var(--s-1)) 0 var(--s-1); }
  .nq-band-deco { position: absolute; inset: 0; overflow: hidden; pointer-events: none; z-index: -1; }
  .nq-glow { position: absolute; top: -4.5rem; right: -4.5rem; width: 11rem; height: 11rem; border-radius: 50%; background: radial-gradient(circle, rgba(232,170,92,0.4) 0%, rgba(232,170,92,0.14) 40%, rgba(232,170,92,0) 70%); }
  .nq-glass { position: absolute; top: 0.5rem; right: 0.75rem; width: 5.25rem; height: 3.25rem; border-radius: 0.875rem; background: linear-gradient(160deg, rgba(251,244,232,0.12), rgba(251,244,232,0.03)); border: 1px solid rgba(251,244,232,0.16); backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
  .nq-band-lattice { position: absolute; top: 1.5rem; right: 1rem; color: rgba(200,135,58,0.6); }
  .nq-on-dark { color: var(--cream); } .nq-on-dark-2 { color: var(--cream-2); }
  .nq-band-line { margin-top: var(--s-1); }
  .nq-band-figure { margin-top: var(--s-2); }
  .nq-figure { font-family: var(--serif); font-weight: 600; font-size: var(--fs-32); line-height: 1.1; color: var(--cream); }
  /* the carved fringe under a band: the hanging scallops of a Newari window's torana */
  .nq-fringe { position: absolute; left: 0; right: 0; top: 100%; height: 0.75rem; background: radial-gradient(circle at 50% 0, var(--wood) 0.6rem, transparent 0.65rem) 0 0 / 1.5rem 0.75rem repeat-x; pointer-events: none; }
  .nq-hero-media { position: relative; aspect-ratio: 12 / 5; max-height: 40vh; width: 100%; overflow: hidden; background: radial-gradient(120% 90% at 70% 0%, #5a3520 0%, #3a2216 40%, var(--wood) 75%); }
  .nq-hero-media img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 30%; }
  .nq-hero-glow { top: -2rem; right: 10%; width: 16rem; height: 16rem; }
  .nq-scrim { position: absolute; left: 0; right: 0; bottom: 0; height: 55%; background: linear-gradient(to bottom, rgba(38,23,15,0) 0%, rgba(38,23,15,0.65) 55%, var(--wood) 100%); }
  .nq-hero-panel { background: var(--wood); padding: 0 0 var(--s-3); }
  .nq-hero-panel p { text-wrap: balance; }
  .nq-hero-panel p { margin-top: var(--s-1); }

  /* the points */
  .nq-points { display: flex; align-items: baseline; gap: var(--s-1); margin-top: var(--s-1); }
  .nq-points-n { font-family: var(--serif); font-weight: 600; font-size: var(--fs-40); line-height: 1; color: var(--cream); }
  .nq-points-u { font-size: var(--fs-20); font-weight: 600; color: var(--cream-2); }
  .nq-meter { height: 0.75rem; border-radius: 0.375rem; background: rgba(251,244,232,0.18); margin: var(--s-2) 0 var(--s-1); overflow: hidden; }
  .nq-meter > span { display: block; height: 100%; width: 100%; border-radius: inherit; background: var(--brass); transform-origin: left center; transition: transform 600ms cubic-bezier(.2,.8,.2,1); }

  /* cards: solid white */
  .nq-card { background: var(--card); border: 1px solid var(--line); border-radius: var(--r-card); box-shadow: var(--shadow); }
  .nq-empty { margin-top: var(--s-3); padding: var(--s-3); display: grid; gap: var(--s-2); justify-items: center; text-align: center; }
  .nq-form { margin-top: var(--s-3); padding: var(--s-3) var(--s-2); display: grid; gap: var(--s-2); }
  .nq-form .nq-h3 { margin: 0; }
  .nq-field-label { display: block; font-size: var(--fs-16); font-weight: 600; margin-bottom: var(--s-1); }
  .nq-ready { padding: var(--s-2); display: grid; gap: var(--s-1); border-color: var(--brass); }
  .nq-ready-reward { font-family: var(--serif); font-weight: 600; font-size: var(--fs-24); line-height: 1.25; margin-bottom: var(--s-1); }
  .nq-tier { padding: var(--s-2); display: flex; gap: var(--s-2); align-items: center; }
  .nq-tier-on { border-color: var(--brass); }
  .nq-tier-icon { flex-shrink: 0; width: var(--tap); height: var(--tap); border-radius: 50%; background: var(--brass-tint); display: flex; align-items: center; justify-content: center; }
  .nq-tier-reward { display: block; font-size: var(--fs-20); font-weight: 600; line-height: 1.3; }
  .nq-tier-pts { flex-shrink: 0; min-width: 5.5rem; padding: var(--s-1); border-radius: var(--r-ctl); background: var(--brass-tint); color: var(--wood); font-weight: 700; font-size: var(--fs-20); line-height: 1.2; text-align: center; }
  .nq-tier-pts > span { display: block; font-size: var(--fs-14); font-weight: 500; color: var(--wood-2); }
  .nq-howto { padding: var(--s-2); display: flex; gap: var(--s-2); align-items: center; }
  .nq-howto-n { flex-shrink: 0; width: 2.5rem; height: 2.5rem; border-radius: 50%; background: var(--wood); color: var(--cream); font-weight: 700; font-size: var(--fs-16); display: flex; align-items: center; justify-content: center; }
  .nq-rules { padding: var(--s-3) var(--s-2); }
  .nq-order { margin-top: var(--s-2); padding: var(--s-2); }
  .nq-order-bad { border-color: var(--bad); }
  .nq-order-items { list-style: none; margin-top: var(--s-2); padding-top: var(--s-1); border-top: 1px solid var(--line); display: grid; gap: var(--s-1); }
  .nq-note-line { display: block; padding-left: var(--s-2); font-style: italic; }
  .nq-steps { list-style: none; display: grid; grid-template-columns: repeat(4, 1fr); gap: var(--s-1); margin-top: var(--s-2); }
  .nq-steps li { text-align: center; min-width: 0; }
  .nq-steps-bar { display: block; height: 0.375rem; border-radius: 0.1875rem; background: var(--line); }
  .nq-step-done .nq-steps-bar { background: var(--brass); }
  .nq-steps-label { display: block; margin-top: var(--s-1); font-size: var(--fs-14); color: var(--wood-2); overflow-wrap: anywhere; }
  .nq-step-done .nq-steps-label { color: var(--wood); }
  .nq-steps li[aria-current] .nq-steps-label { font-weight: 700; }

  /* the menu */
  .nq-sticky { position: sticky; top: var(--bar); z-index: 20; background: var(--plaster); border-bottom: 1px solid var(--line); }
  .nq-sticky-search { border-bottom: none; padding: var(--s-2) 0 var(--s-1); }
  .nq-hero + .nq-sticky-search { padding-top: var(--s-2); }
  .nq-search { position: relative; }
  .nq-search-icon { position: absolute; left: calc(var(--s-2) + 0.875rem); top: 50%; transform: translateY(-50%); color: var(--wood-2); pointer-events: none; }
  .nq-search-input { padding-left: 2.75rem !important; padding-right: 3rem !important; }
  .nq-search-clear { position: absolute; right: calc(var(--s-2) + 0.125rem); top: 50%; transform: translateY(-50%); }
  .nq-back { min-height: 3rem; width: 100%; display: flex; align-items: center; gap: var(--s-1); background: none; border: none; color: var(--wood); cursor: pointer; padding: 0; text-align: left; }
  .nq-back-all { font-size: var(--fs-16); font-weight: 600; color: var(--brass-ink); white-space: nowrap; }
  .nq-back-name { font-size: var(--fs-20); font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .nq-rail { display: flex; gap: var(--s-2); overflow-x: auto; scrollbar-width: none; padding: var(--s-h) var(--s-2) var(--s-1); scroll-padding: var(--s-2); scroll-snap-type: x proximity; max-width: ${MAXW}px; margin: 0 auto; }
  .nq-rail::-webkit-scrollbar { display: none; }
  .nq-pop { flex-shrink: 0; width: 10rem; overflow: hidden; scroll-snap-align: start; }
  .nq-pop-img { display: block; width: 100%; height: 6.5rem; object-fit: cover; background: var(--brass-tint); }
  .nq-ph { display: flex; align-items: center; justify-content: center; color: var(--brass-ink); background: var(--brass-tint); }
  .nq-pop-body { padding: var(--s-1) var(--s-2) var(--s-2); display: grid; gap: var(--s-1); }
  .nq-pop-name { font-size: var(--fs-16); font-weight: 600; line-height: 1.35; min-height: 2.7em; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .nq-price { font-size: var(--fs-16); font-weight: 700; color: var(--brass-ink); font-variant-numeric: lining-nums tabular-nums; }
  .nq-cat { display: flex; flex-direction: column; text-align: left; overflow: hidden; cursor: pointer; color: var(--wood); padding: 0 0 var(--s-2); font: inherit; }
  .nq-cat-img { display: block; width: 100%; height: 6rem; object-fit: cover; flex-shrink: 0; }
  .nq-cat-name { display: block; padding: var(--s-1) var(--s-2) 0; font-size: var(--fs-20); font-weight: 700; line-height: 1.3; }
  .nq-cat-count { display: block; padding: 0 var(--s-2); font-size: var(--fs-14); color: var(--wood-2); }
  .nq-item { overflow: hidden; }
  .nq-item-img { display: block; width: 100%; height: auto; aspect-ratio: 16 / 10; object-fit: cover; background: var(--brass-tint); }
  .nq-item-body { padding: var(--s-2); display: flex; gap: var(--s-2); align-items: flex-end; }
  .nq-badge { display: inline-block; margin-bottom: var(--s-1); padding: 0 var(--s-1); border-radius: 0.5rem; background: var(--brass-tint); color: var(--brass-ink); font-size: var(--fs-14); font-weight: 700; line-height: 1.75; }
  .nq-item-name { font-size: var(--fs-20); font-weight: 700; line-height: 1.3; }
  .nq-item-desc { margin-top: var(--s-h); }
  .nq-clamp2 { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .nq-item-price { margin-top: var(--s-1); font-size: var(--fs-20); font-weight: 700; color: var(--brass-ink); }
  .nq-vat { margin-left: var(--s-1); font-family: var(--sans); font-size: var(--fs-14); font-weight: 500; color: var(--wood-2); }
  .nq-more { width: 100%; min-height: var(--tap); display: flex; align-items: center; justify-content: center; gap: var(--s-1); background: none; border: none; border-top: 1px solid var(--line); color: var(--brass-ink); font: inherit; font-size: var(--fs-16); font-weight: 600; cursor: pointer; }
  .nq-flip { transform: rotate(180deg); }
  .nq-item-extra { padding: 0 var(--s-2) var(--s-2); display: grid; gap: var(--s-2); }
  .nq-video { border-radius: var(--r-ctl); overflow: hidden; border: 1px solid var(--line); height: 13rem; position: relative; isolation: isolate; }
  .nq-note-saved { display: flex; align-items: center; gap: var(--s-1); padding: var(--s-1) var(--s-2); border-radius: var(--r-ctl); background: var(--brass-tint); }
  .nq-add { flex-shrink: 0; position: relative; width: 3rem; height: 3rem; border-radius: 50%; border: none; background: var(--wood); color: var(--cream); cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .nq-add-sm { width: var(--tap); height: var(--tap); }
  .nq-add-count { position: absolute; top: -0.375rem; right: -0.375rem; min-width: 1.5rem; height: 1.5rem; padding: 0 0.25rem; border-radius: 0.75rem; background: var(--brass-tint); color: var(--wood); border: 1px solid var(--brass); font-size: var(--fs-14); font-weight: 700; line-height: 1.375rem; }
  .nq-stepper { flex-shrink: 0; display: flex; align-items: center; gap: var(--s-h); background: var(--card); border: 1px solid var(--field); border-radius: 1.625rem; }
  .nq-step { width: 3rem; height: 3rem; border: none; border-radius: 50%; background: none; color: var(--wood); cursor: pointer; display: flex; align-items: center; justify-content: center; }
  .nq-step-more { background: var(--wood); color: var(--cream); }
  .nq-step-n { min-width: 1.5rem; text-align: center; font-size: var(--fs-20); font-weight: 700; font-variant-numeric: tabular-nums; }

  /* controls */
  .nq-btn { min-height: 3rem; padding: 0 var(--s-3); border-radius: 1.5rem; border: 1px solid transparent; font: inherit; font-size: var(--fs-16); font-weight: 700; line-height: 1.25; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: var(--s-1); text-align: center; }
  .nq-btn-primary { background: var(--wood); color: var(--cream); }
  .nq-btn-quiet { background: var(--card); color: var(--wood); border-color: var(--field); }
  .nq-btn-text { background: none; color: var(--wood-2); font-weight: 600; text-decoration: underline; text-underline-offset: 0.2em; padding: 0 var(--s-1); }
  .nq-btn-sm { min-height: var(--tap); padding: 0 var(--s-2); flex-shrink: 0; }
  .nq-btn-block { width: 100%; }
  .nq-btn-lg { min-height: 3.5rem; font-size: var(--fs-20); }
  .nq-icon-btn { width: var(--tap); height: var(--tap); flex-shrink: 0; border: none; border-radius: 50%; background: none; color: var(--wood-2); cursor: pointer; display: inline-flex; align-items: center; justify-content: center; }
  .nq-input { width: 100%; min-width: 0; min-height: 3rem; padding: 0 var(--s-2); background: var(--card); border: 1px solid var(--field); border-radius: var(--r-ctl); color: var(--wood); font: inherit; font-size: var(--fs-16); }
  .nq-input::placeholder { color: var(--wood-2); opacity: 1; }
  .nq-cc { width: 6.5rem; flex-shrink: 0; }
  .nq-otp { font-size: var(--fs-24); letter-spacing: 0.3em; font-variant-numeric: tabular-nums; }

  /* the dock: the order bar and messages, above the tabs */
  .nq-dock { position: fixed; left: 0; right: 0; bottom: calc(4.5rem + env(safe-area-inset-bottom)); z-index: 40; display: flex; justify-content: center; padding: 0 var(--s-2); }
  .nq-cartbar { width: 100%; max-width: ${MAXW - 32}px; min-height: 3.5rem; justify-content: space-between; box-shadow: 0 8px 24px rgba(38,23,15,0.28); }
  .nq-cartbar-vat { display: block; font-size: var(--fs-14); font-weight: 500; color: var(--cream-2); }
  .nq-toast-dock { z-index: 60; }
  .nq-toast { width: 100%; max-width: ${MAXW - 32}px; min-height: 3.25rem; padding: var(--s-1) var(--s-2); border-radius: var(--r-card); border: 1px solid var(--field); background: var(--card); color: var(--wood); font: inherit; font-size: var(--fs-16); text-align: left; box-shadow: 0 8px 24px rgba(38,23,15,0.18); cursor: pointer; }
  .nq-toast-bad { border-color: var(--bad); border-width: 2px; }

  /* the tabs */
  .nq-nav { position: fixed; left: 0; right: 0; bottom: 0; z-index: 50; background: var(--card); border-top: 1px solid var(--line); padding-bottom: env(safe-area-inset-bottom); }
  .nq-nav-row { display: flex; padding-left: 0; padding-right: 0; }
  .nq-tab { flex: 1; min-height: 4rem; padding: var(--s-h) 0; background: none; border: none; cursor: pointer; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.125rem; color: var(--wood-2); font: inherit; font-size: var(--fs-14); font-weight: 500; line-height: 1.3; position: relative; }
  .nq-tab-icon { display: flex; align-items: center; justify-content: center; width: 3.5rem; height: 2rem; border-radius: 1rem; transition-property: background-color; transition-duration: 200ms; }
  .nq-tab[aria-current] { color: var(--wood); font-weight: 700; }
  .nq-tab[aria-current] .nq-tab-icon { background: var(--brass-tint); }
  .nq-tab-badge { position: absolute; top: 0.25rem; left: calc(50% + 0.625rem); min-width: 1.5rem; height: 1.5rem; padding: 0 0.25rem; border-radius: 0.75rem; background: var(--wood); color: var(--cream); font-size: var(--fs-14); font-weight: 700; line-height: 1.5rem; }

  /* the order sheet and the welcome popup: a solid card on a veil */
  .nq-sheet:focus, .nq-welcome:focus { outline: none; }
  .nq-veil { position: fixed; inset: 0; z-index: 120; background: rgba(38,23,15,0.6); display: flex; align-items: center; justify-content: center; padding: 0 var(--s-2); animation: nq-fade 200ms ease-out both; }
  .nq-veil-sheet { z-index: 55; align-items: flex-end; padding: 0; }
  .nq-sheet { width: 100%; max-width: ${MAXW}px; max-height: 88vh; max-height: 88dvh; overflow-y: auto; background: var(--card); border-radius: 1.25rem 1.25rem 0 0; padding: var(--s-2) var(--s-2) calc(var(--s-2) + env(safe-area-inset-bottom)); animation: nq-up 260ms cubic-bezier(.2,.8,.2,1) both; }
  .nq-line { padding: var(--s-2) 0; border-bottom: 1px solid var(--line); }
  .nq-line-name { font-size: var(--fs-16); font-weight: 600; }
  .nq-total { margin: var(--s-3) 0 var(--s-2); align-items: baseline; }
  .nq-total-n { font-family: var(--serif); font-weight: 600; font-size: var(--fs-32); line-height: 1.1; }
  .nq-welcome { width: 100%; max-width: 26rem; max-height: 92vh; max-height: 92dvh; overflow-y: auto; background: var(--card); border-radius: 1.25rem; padding: var(--s-4) var(--s-3) var(--s-2); box-shadow: 0 24px 48px rgba(38,23,15,0.3); animation: nq-up 300ms cubic-bezier(.2,.8,.2,1) both; text-align: center; }
  .nq-clip { overflow: hidden; transition: height 300ms cubic-bezier(.2,.8,.2,1); }
  .nq-track { display: flex; align-items: flex-start; transition: transform 350ms cubic-bezier(.2,.8,.2,1); }
  .nq-slide { flex-shrink: 0; padding: 0 0.125rem; }
  .nq-welcome-icon { width: 3.5rem; height: 3.5rem; margin: 0 auto var(--s-2); border-radius: 50%; background: var(--brass-tint); color: var(--brass-ink); display: flex; align-items: center; justify-content: center; }
  .nq-welcome-steps { text-align: left; padding-left: var(--s-3); display: grid; gap: var(--s-1); margin-top: var(--s-1); }
  .nq-chips { list-style: none; display: flex; flex-wrap: wrap; justify-content: center; gap: var(--s-1); margin: var(--s-2) 0 var(--s-1); }
  .nq-chip { display: grid; padding: var(--s-1) var(--s-2); border-radius: var(--r-ctl); background: var(--brass-tint); min-width: 6rem; line-height: 1.35; }
  .nq-dots { display: flex; justify-content: center; gap: var(--s-1); margin: var(--s-1) 0; }
  .nq-dot-btn { width: var(--tap); height: var(--tap); display: flex; align-items: center; justify-content: center; background: none; border: none; cursor: pointer; }
  .nq-dot { width: 0.5rem; height: 0.5rem; border-radius: 0.25rem; background: var(--field); transition-property: width, background-color; transition-duration: 200ms; }
  .nq-dot-on { width: 1.5rem; background: var(--wood); }
  .nq-welcome .nq-btn-block + .nq-btn-block { margin-top: var(--s-1); }

  .nq-center { min-height: 100vh; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: var(--s-4); text-align: center; gap: var(--s-2); }

  /* states */
  .nq button:focus-visible, .nq input:focus-visible, .nq select:focus-visible { outline: 3px solid var(--brass); outline-offset: 2px; }
  .nq-band button:focus-visible { outline-color: var(--cream); }
  .nq button:disabled { opacity: 0.6; cursor: wait; }
  .nq button { -webkit-tap-highlight-color: transparent; transition-property: transform, background-color, opacity; transition-duration: 150ms; transition-timing-function: ease-out; }
  .nq button:active:not(:disabled) { transform: scale(0.97); }
  .nq img { outline: 1px solid rgba(0,0,0,0.08); outline-offset: -1px; }
  .nq-hero-media img { outline: none; }
  .nq-sk { background: linear-gradient(90deg, var(--brass-tint) 0%, #FBF6EE 50%, var(--brass-tint) 100%); background-size: 200% 100%; animation: nqsk 1.2s ease-in-out infinite; }
  @keyframes nqsk { from { background-position: 100% 0; } to { background-position: -100% 0; } }
  @keyframes nq-in { from { opacity: 0; transform: translateY(0.5rem); } to { opacity: 1; transform: none; } }
  @keyframes nq-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes nq-up { from { opacity: 0; transform: translateY(1.5rem); } to { opacity: 1; transform: none; } }
  @media (prefers-reduced-motion: reduce) {
    .nq-sk, .nq-main, .nq-veil, .nq-sheet, .nq-welcome { animation: none; }
    .nq button, .nq-track, .nq-clip, .nq-meter > span, .nq-dot, .nq-tab-icon { transition: none; }
    .nq button:active:not(:disabled) { transform: none; }
  }
`;
