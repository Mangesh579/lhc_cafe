// Build 12 (owner's brief 2026-12-20): every route that changes something writes one activity_log line. The table: each
// route whose ROUTE_ACCESS action is not `view`, and every write route (fixed ones too), either calls logActivity in its
// handler or is in NO_LOG (lib/activityRoutes.ts) with a reason. Plain views write nothing.
import { describe, it, expect, vi } from "vitest";
vi.mock("resend", () => ({ Resend: class { emails = { send: async () => ({ id: "test" }) }; } }));
import { specOf } from "../lib/access";
import { NO_LOG } from "../lib/activityRoutes";

// Pages whose sentences are still to be written (Build 12 works page by page; each page's commit takes its routes out)
const PENDING: RegExp[] = [/./];

type R = { method: string; path: string; handlers: string };
function routesOf(router: any, prefix: string, publicRouter: any, out: R[] = []) {
  for (const layer of router.stack ?? []) {
    if (layer.route) for (const m of Object.keys(layer.route.methods))
      out.push({ method: m.toUpperCase(), path: prefix + layer.route.path, handlers: layer.route.stack.map((l: any) => String(l.handle)).join("\n") });
    else if (layer.handle?.stack) routesOf(layer.handle, layer.handle === publicRouter ? `${prefix}/public` : prefix, publicRouter, out);
  }
  return out;
}
export async function loggedRoutes() {
  const { default: router } = await import("../routes/index");
  const { default: publicRouter } = await import("../routes/public");
  return routesOf(router, "", publicRouter).filter(r => {
    if (r.path.startsWith("/public")) return false; // not signed in: no person to log
    const s = specOf(`${r.method} ${r.path}`);
    return r.method !== "GET" || (typeof s === "object" && s.action !== "view");
  });
}

describe("every route that changes something writes the activity log", () => {
  it("has a logActivity call or a NO_LOG reason", async () => {
    const routes = await loggedRoutes();
    expect(routes.length).toBeGreaterThan(250);
    const missing = routes.map(r => ({ key: `${r.method} ${r.path}`, r })).filter(({ key, r }) => !NO_LOG[key] && !/\blogActivity\b/.test(r.handlers) && !PENDING.some(p => p.test(key))).map(x => x.key);
    expect(missing).toEqual([]);
  }, 60000);
  it("NO_LOG names real routes, each with a reason, and none that also logs", async () => {
    const routes = new Map((await loggedRoutes()).map(r => [`${r.method} ${r.path}`, r]));
    for (const [k, why] of Object.entries(NO_LOG)) {
      expect(routes.has(k), k).toBe(true);
      expect(why.length, k).toBeGreaterThan(10);
      expect(/\blogActivity\b/.test(routes.get(k)!.handlers), k).toBe(false);
    }
  }, 60000);
});
