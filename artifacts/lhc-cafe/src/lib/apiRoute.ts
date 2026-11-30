// Speed (2026-11-30): the optional direct route over the café network. Without VITE_LAN_API_BASE this file only keeps
// the browser's own fetch (rawFetch, for honest speed tests) and changes nothing. With it, API calls go straight to the
// PC in the building when that address answers, and back to the tunnel when it does not (checked again every minute).
const TUNNEL_BASE = String(import.meta.env.VITE_API_BASE ?? "").replace(/\/$/, "");
const LAN_BASE = String(import.meta.env.VITE_LAN_API_BASE ?? "").replace(/\/$/, "");

const w = window as any;
export const rawFetch: typeof fetch = w.__rawFetch ?? window.fetch.bind(window);
w.__rawFetch = rawFetch;

let usingLan = false;
let lanBadUntil = 0;

export function getRouteInfo() {
  return { lanConfigured: !!LAN_BASE && !!TUNNEL_BASE, usingLan };
}

async function probeLan(): Promise<boolean> {
  try {
    const r = await rawFetch(`${LAN_BASE}/api/speed/ping?x=${Date.now()}`, { signal: AbortSignal.timeout(1200), cache: "no-store" });
    return r.ok;
  } catch { return false; }
}

if (LAN_BASE && TUNNEL_BASE && !w.__apiRouteInstalled) {
  w.__apiRouteInstalled = true;
  probeLan().then(ok => { usingLan = ok; });
  setInterval(async () => { if (Date.now() >= lanBadUntil) usingLan = await probeLan(); }, 60000);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (!usingLan || !url.startsWith(TUNNEL_BASE + "/")) return rawFetch(input, init);
    const lanUrl = LAN_BASE + url.slice(TUNNEL_BASE.length);
    const method = String(init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    const lanInput: RequestInfo | URL = typeof input === "string" || input instanceof URL ? lanUrl : new Request(lanUrl, input);
    return rawFetch(lanInput, init).catch(err => {
      // the direct route failed: the tunnel for a minute, then try again. A GET is safe to repeat; a change is not
      usingLan = false; lanBadUntil = Date.now() + 60000;
      if (method === "GET") return rawFetch(input, init);
      throw err;
    });
  }) as typeof fetch;
}
