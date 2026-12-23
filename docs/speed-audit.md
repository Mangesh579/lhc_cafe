# Printing on Android and speed: findings (2026-12-23, branch fix-print-speed)

Measured on the demo copy. A proxy in front of the demo API added 300 ms to every request, to stand in for the tunnel. Browser: Edge (Chromium), 1366x768, signed in as the admin. "Depth" is the longest chain of API calls that wait for one another. "Data" is the time from opening the page until the last call of the first burst has answered.

## A. Printing on Android

- **Every print path:**
  - A hidden iframe that gets the bill's HTML, then `print()` on it, after 300 or 500 ms or once its images load. This covers lib/kot.ts `printReceiptHtml` (KOT, customer bill, tax invoice and most vouchers), lib/cafeReprint.ts, the POS receipt button and the Orders bill and NC bill.
  - `window.open` while the click runs (ActivityLog, CustomRoles, Folio), or a blob URL (expenseApi, events).
  - `window.print()` on Help.
  - There is no rawbt:, intent: or share link, and no direct-printer path, in the code before or after the UI passes.
- **The customer bill and KOT buttons are unchanged.** lib/kot.ts last changed on 2026-12-15 (DEMO_MODE). The POS receipt Print button and the Orders KOT, NC bill and bill buttons are byte-identical between f708eb2 (the commit before ui-pass-2) and main. The print document is self-contained: its own `<style>`, nothing from index.css. So the dark-mode script in index.html and the new CSS never reach it.
- **What the UI passes did change:** about 15 "print it now?" questions went from the browser's `confirm()` to the app's own popup (`askConfirm`, "Print ... / Not now"). Merges 4cd9daa, c4c49f9 and 4ad11f7 made this change. The reprint reason went from `prompt()` to `askReprint`. In every one of these places the old `confirm()` already came after an awaited save. So the old print also ran outside the first click. The new popup's button is a fresh click.
- **User activation measured in Chromium** (a test page that copies the three patterns, tapped on an emulated phone). Tap → print iframe after 500 ms: active. Tap → popup → "Print" → iframe after 300 ms (askConfirm): active. Popup → "Print" → a 300 ms API call → iframe: the page is active but the new iframe is not. The fee invoice and the supplier payment voucher work this way, as they did before (the old code awaited the same call after `confirm()`).
- **Conclusion:** no commit between f708eb2 and main changes how the bill or KOT print is started. "Open the printer app first, then it prints" is how Android behaves when the printer's print-service app has been stopped in the background. Battery optimisation, an app update or a system update can stop it. A web page cannot start or wake that app. Nothing was changed for printing. The device checks to ask the owner for are in the report.

## B. Speed

### 1. Calls per page on opening (300 ms added per request)

| Page | Calls | Depth | Data at | Notes |
|---|---|---|---|---|
| Orders | 6 | 2 | 2.5 s | /auth/me first, then orders, VAT status, the two notification polls |
| POS | 9 | 2 | 2.1 s | menu items, categories, tables, customers, VAT preview in parallel |
| Dashboard | 22 | 8 | 2.6 s main cards; 6.7 s all | the connection-speed card makes 5 pings one after another plus a download; server stats and health take 1.5 to 1.9 s on the API (Cloudinary call, disk checks) |
| Hotel (Today) | 6 | 3 | 3.0 s | /hotel/today (15 kB), then /hotel/payment-states for its ids |
| Inventory | 12 → 11 | 3 → 2 | 2.45 → 2.18 s | the "Set up buying packs" card fetched twice; fixed on this branch |
| Cash drawer | 6 | 2 | 1.9 s | day and history in parallel |

Every full page load waits for /auth/me (one round trip) before the page's own calls start, because the pages check access first. Moving between pages inside the app doesn't wait: /auth/me is already cached.

### 2. Polling (one open device)

| Timer | Calls | Every | Hidden tab |
|---|---|---|---|
| contexts/notifications.tsx /api/orders-signal | 12/min | 5 s | keeps running (the new-order sound) |
| contexts/notifications.tsx /api/table-requests | 12/min | 5 s | keeps running (call waiter / bill sound) |
| Orders page /api/orders (React Query) | 12/min | 5 s | pauses |
| /auth/me (React Query) | 1/min | 60 s | pauses; also on window focus |
| StockRequestsCard (Dashboard) | 4/min | 15 s | pauses |
| ServerStatsCard (Dashboard, admin) | 2/min | 30 s | pauses |
| ProfitTodayCard (Dashboard) | 1/min | 60 s | keeps running |
| MenuGapsBanner (Menu) | 2/min | 30 s | pauses |
| Owner page | 1/min | 60 s | pauses |
| UpdateNotice /version.json | 1 per 5 min | | static file, Vercel |

Measured over one minute: Orders 36 calls/min visible and 24 hidden, Dashboard 32 and 25, POS 25 and 24. Each poll answer is 2 bytes when nothing is new. The test faked the hidden state; a real hidden Chrome tab also slows timers down after a few minutes.

### 3. Bundle (production build)

| | Main JS | gzip | CSS | gzip | Other JS |
|---|---|---|---|---|---|
| f708eb2 (before ui-pass-2) | 3,015 kB | 817 kB | 138 kB | 22.3 kB | html2canvas 201 kB, jspdf (index.es) 159 kB, purify 29 kB (loaded on use) |
| main (10271bf) | 3,118 kB | 850 kB | 146 kB | 23.5 kB | the same |

The UI passes and dark mode added 4% (33 kB gzip). All 32 pages, xlsx (13 files import it), jspdf (3), recharts (2) and date-fns are in one file that every device downloads and parses before the login screen. The first load makes 3 requests to the app's own site (HTML, JS, CSS), plus the Google Fonts stylesheet and font files on two more domains.

### 4. Caching and connections

- The API compresses (brotli) and sends ETags.
- The web calls the API on a single origin (VITE_API_BASE), so the browser reuses one TLS connection.
- Static files have hashed names, so Vercel serves them with a long cache.
- No API GET sends a cache hint (Cache-Control). None was added: the data changes during service.

### 5. API timings (demo copy, no delay, median of 5)

Slowest: /system/health 1.90 s, /system/server-stats 1.54 s, /speed/server 0.47 s, /hotel/today 0.22 s, /hotel/payment-states 0.14 s. Everything else is 6 to 28 ms. The first three are not SQL: an outside call (Cloudinary usage), disk and memory reads, and a deliberate speed-test download. Their time on the server PC will differ from this machine. The demo holds little data, so EXPLAIN on it would not prove an index. No index or migration was added.

### 6. Causes, ranked, with the proposed fix (only 6c was done)

1. **One 3.1 MB JavaScript file** (850 kB over the wire). It is parsed on every phone before anything shows. Fix: load each page on first use (React.lazy per route), and xlsx and jspdf only when exporting. Risk: a device still on an old build asks for a file Vercel no longer has, so the loader must reload the page when that happens. Not done: it needs the owner's yes.
2. **Two notification polls every 5 s on every device, also when hidden** (24 calls a minute through the tunnel, all day). Fix: one call that answers both (an API change). Pausing while hidden would stop the new-order and waiter sounds on a device in the background, so that is the owner's choice, for example every 15 s while hidden.
3. **/auth/me before every page's data on a full load** (one round trip, 0.3 to 0.5 s). Fix: show the last known access at once and confirm it in the background. The server still checks every call. Needs the owner's yes, because a just-removed page could show for a moment before the guard closes it.
4. **Dashboard: the speed card's 6 calls in a row, plus health (1.9 s) and server stats (1.5 s)** on every open. Fix: run the speed test on a button press, and keep health's Cloudinary figure for a few minutes on the server.
5. **Hotel Today then payment-states** (two calls in a row). Fix: /hotel/today returns the payment states too (an API change).
6. **Inventory fetched "Set up buying packs" twice.** Fixed (6c below).
7. **The Orders page polls /api/orders every 5 s besides /orders-signal.** Fix: reload the list only when the signal shows a change. The 5-second countdown on the page would change, so this needs the owner's yes.

6c. Done on this branch: the pack card skips the identical second call when the ingredient list first arrives. It still reloads after an ingredient is saved (unchanged trigger: the list changing).

## 7. Done in fix-speed-2 (owner's decisions, 2026-12-23)

The owner said yes to 1, 2, 3, 4, 5 and 7. Pausing the chimes while hidden was refused: kitchen and waiter devices in the background must still sound.

- **1. Pages load on first use** (lib/lazyPage.tsx, App.tsx: 30 pages; the sign-in page and "not found" stay in the main file). Excel and PDF libraries load when an export is pressed (lib/exportLibs.ts, 13 files). If a device on an old build asks for a page file the new deploy no longer has, the page reloads once. A second failure within a minute shows "This page could not be loaded" with a Reload button, so it never loops (checked with a copy that has one page file missing: 1 reload, then the message).
- **2. One call for both chimes:** GET /api/live-signal returns { kots, tableRequests }, the same data as /orders-signal and /table-requests. It runs every 5 s, never slowed or paused while hidden. Both old routes stay. A web on an API without the new route (404) uses the two old calls and tries the new one again after 5 minutes.
- **3. Last known access at once:** the last /auth/me answer of this sign-in (tied to the token) is shown on a full page load while the fresh one is fetched. The page guard re-checks on the fresh answer, so a page whose access is gone closes at once (the NoAccess screen). The server still checks every call. Sign-out clears the copy.
- **4. Dashboard speed test on a button:** "Test the connection" (then "Test again"). The server keeps the Cloudinary usage figure for 5 minutes.
- **5. /hotel/today sends payStates** for the rooms in house, the same as /hotel/payment-states for those bookings. The old route stays for older builds and other lists.
- **7. Orders reloads only on a change:** /live-signal?orders=1 adds a fingerprint (SHA-1) of the exact list GET /orders?active=1 sends this viewer. The page reloads when the fingerprint moves, every 30 s for safety, and on Refresh. The header says "Live" instead of the 5-second countdown. Against an older API the page keeps the 5-second refresh and the countdown. Test: __tests__/liveSignal.test.ts (new order, new KOT, status, notes, table move, an item taken off, a KOT cancelled, a discount, a payment, a cancelled bill, a change from another login, a change written outside the order routes; and no move when nothing changed).

### Before and after (demo, 300 ms added per request, median of 3 runs)

"First data" is the first page call that answers (sign-in, health and the chime poll left out). "All data" is when the opening burst ends. A repeat open is a device that opened the app before, the usual case; a first open is a browser with nothing saved.

| Page | Calls on open | Longest chain, repeat open (first open) | First data, repeat open | All data, repeat open | First data, first open |
|---|---|---|---|---|---|
| Orders | 6 → 6 | 2 → 1 (2 → 2) | 1,189 → 881 ms | 1,211 → 893 ms | 1,903 → 2,013 ms |
| POS | 9 → 8 | 2 → 1 (2 → 2) | 1,324 → 864 ms | 1,638 → 890 ms | 1,915 → 1,952 ms |
| Dashboard | 20 → 13 | 7 → 1 (7 → 2) | 1,193 → 911 ms | 3,530 → 2,956 ms | 2,079 → 1,973 ms |
| Hotel (Today) | 6 → 4 | 3 → 1 (3 → 2) | 1,535 → 1,240 ms | 2,020 → 1,240 ms | 2,148 → 2,338 ms |
| Inventory | 11 → 10 | 2 → 1 (2 → 2) | 1,340 → 868 ms | 1,668 → 1,196 ms | 1,911 → 1,923 ms |
| Cash drawer | 6 → 5 | 2 → 1 (2 → 2) | 1,181 → 876 ms | 1,284 → 949 ms | 1,790 → 1,917 ms |

On a first open the chain is still 2: no saved access yet, so the page's file and its data wait for /auth/me, as before. That open is about 0.1 to 0.2 s slower here because of the page's extra file. These numbers leave out downloading and parsing the main file, which shrank from 3,118 kB (850 kB gzip) to 453 kB (143 kB gzip). On a phone over the tunnel that saving is far larger than 0.2 s. The Dashboard's last cards (server health and server stats, 1.3 to 1.6 s each on this machine) wait on pg_database_size(), which takes 722 ms here on Windows. Cloudinary is not set up on the demo.

Files on a first open: before, 2 files (3,264 kB) for every page. After, Orders 18 files (698 kB), POS 17 (637 kB), Dashboard 11 (1,036 kB), Hotel 19 (981 kB).

Polling per device per minute (visible / hidden): Orders 36 / 24 → 15 / 12. Dashboard 32 / 25 → 20 / 13. POS 25 / 24 → 13 / 12. On the Orders page a change made on another device showed in 3.1 to 4.9 s; with nothing changing the list reloaded once in 31 s (was every 5 s).
