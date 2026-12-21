// Build 15 (E4, owner's brief 2026-12-21): Users > Roles > "Print access list". One block per login, logins grouped by role:
// the name and role (custom roles marked), the bundles it gets, each page in plain words (No access / Read only / the actions
// it holds, sensitive ones marked) and the separation-of-duties warnings; at the end the locked list ("Always the admin's") and
// when it was printed. A printable A4 page (format=print) or a CSV. The admin's only (on the locked list, "fixed" in
// ROUTE_ACCESS like the other Roles routes); each download or print writes one activity line.
import { Router } from "express";
import type { Response } from "express";
import { db, usersTable } from "@workspace/db";
import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { AREAS, ACTIONS, GRID_ROLES, LOCKED, CONFINED, SENSITIVE_ACTIONS, actionsOf, effectiveFrom, gridRolesOf, isCustomRole, loadState, roleLabelIn, sodWarnings, type Effective } from "../lib/access";
import { logActivity, bsDay } from "../lib/activity";
import { nepalDay } from "../lib/ledgerData";
import { SOFTWARE_NAME } from "../lib/brand";

const router = Router();

type Page = { page: string; access: string; sensitive: string[] };
export type AccessBlock = { username: string; role: string; roleLabel: string; custom: boolean; switchedOff: boolean; bundles: string[]; note: string | null; pages: Page[]; warnings: string[] };

const SENSITIVE = new Set(SENSITIVE_ACTIONS);
const label = (x: string) => ACTIONS[x]?.label ?? x;
// one page in words: what the role may do there (View comes with any action, so it is not repeated)
function pageWords(e: Effective[string] | undefined, all: string[]): Page | null {
  if (!e?.view) return null;
  const acts = all.filter(x => x !== "view" && e.acts.includes(x));
  return { page: "", access: acts.length ? acts.map(x => SENSITIVE.has(x) ? `${label(x)} (sensitive)` : label(x)).join(", ") : "Read only", sensitive: acts.filter(x => SENSITIVE.has(x)).map(label) };
}
const NO_ACCESS = "No access";

export async function accessBlocks(): Promise<AccessBlock[]> {
  const state = await loadState();
  const users = (await db.select({ username: usersTable.username, role: usersTable.role }).from(usersTable)).sort((a, b) => a.username.localeCompare(b.username));
  const custom = gridRolesOf(state).filter(isCustomRole).sort((a, b) => roleLabelIn(state, a).localeCompare(roleLabelIn(state, b)));
  const order = ["admin", ...GRID_ROLES, ...custom, "ird", "disabled"];
  const rank = (r: string) => { const i = order.indexOf(r); return i < 0 ? order.length : i; };
  return users.sort((a, b) => rank(a.role) - rank(b.role)).map(u => {
    const c = state.custom.get(u.role);
    const base = { username: u.username, role: u.role, roleLabel: u.role === "admin" ? "Admin" : u.role === "ird" ? "IRD officer" : u.role === "disabled" ? "Disabled" : roleLabelIn(state, u.role), custom: !!c, switchedOff: !!c && !c.active };
    if (u.role === "admin") return { ...base, bundles: [], note: "Every page and every action, and everything on the locked list.", pages: [], warnings: [] }; // one line, not 50 rows of "Everything"
    if (u.role === "ird") return { ...base, bundles: [], note: "Read only, outside the access grid: Hotel > Books > Registers, their downloads, Data export and Help.", pages: [], warnings: [] };
    if (u.role === "disabled" || (!c && !(GRID_ROLES as readonly string[]).includes(u.role))) return { ...base, bundles: [], note: "Cannot sign in.", pages: [], warnings: [] };
    const e = effectiveFrom(state, u.role);
    const bundles = (state.roles.get(u.role) ?? []).map(id => state.bundles.get(id)?.name).filter((n): n is string => !!n);
    const pages = AREAS.map(a => { const p = pageWords(e[a.key], actionsOf(a)); return { page: a.label, access: p?.access ?? NO_ACCESS, sensitive: p?.sensitive ?? [] }; });
    const note = base.switchedOff ? "This role is switched off: its logins cannot sign in." : CONFINED[u.role] ? "Kept to its own screens, whatever its bundles give (fixed in the app)." : null;
    return { ...base, bundles, note, pages, warnings: sodWarnings(e) };
  });
}

const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s; };
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const nepalTime = (d: Date) => new Date(d.getTime() + 345 * 60_000).toISOString().slice(11, 16);
const roleWords = (b: AccessBlock) => `${b.roleLabel}${b.custom ? " (your role)" : ""}${b.switchedOff ? ", switched off" : ""}`;

router.get("/auth/access-list", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const print = req.query.format === "print";
  const blocks = await accessBlocks(), now = new Date();
  const printed = `${bsDay(nepalDay(now))} ${nepalTime(now)}`;
  logActivity(req, { page: "users", action: print ? "print" : "export", what: `${print ? "Printed" : "Downloaded"} the access list (${blocks.length} login${blocks.length === 1 ? "" : "s"})` });
  res.setHeader("Cache-Control", "no-store");
  if (!print) {
    const head = ["Login", "Role", "Bundles", "Page", "Access", "Sensitive actions", "Separation-of-duties warnings"];
    const lines = blocks.flatMap(b => (b.pages.length ? b.pages : [{ page: "", access: b.note ?? "", sensitive: [] }]).map(p => [b.username, roleWords(b), b.bundles.join("; "), p.page, p.access, p.sensitive.join("; "), b.warnings.join(" ")]));
    res.setHeader("Content-Disposition", `attachment; filename="access-list-${nepalDay(now)}.csv"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.type("text/csv").send("\uFEFF" + [`Access list: ${blocks.length} logins, printed ${printed} by ${req.user?.username ?? ""}`, head.join(","), ...lines.map(l => l.map(csvCell).join(",")),
      "", "Always the admin's (never in a bundle)", ...LOCKED.map(l => csvCell(l.what))].join("\r\n"));
    return;
  }
  const groups: { role: string; title: string; list: AccessBlock[] }[] = [];
  for (const b of blocks) { const g = groups.at(-1); if (g?.role === b.role) g.list.push(b); else groups.push({ role: b.role, title: roleWords(b), list: [b] }); }
  const block = (b: AccessBlock) => {
    const open = b.pages.filter(p => p.access !== NO_ACCESS), closed = b.pages.filter(p => p.access === NO_ACCESS);
    return `<section class="login"><h3>${esc(b.username)} <span>${esc(roleWords(b))}</span></h3>
<p><b>Bundles:</b> ${b.bundles.length ? b.bundles.map(esc).join(", ") : b.role === "admin" || b.role === "ird" ? "none needed" : "none"}</p>${b.note ? `<p class="note">${esc(b.note)}</p>` : ""}
${open.length ? `<table><thead><tr><th>Page</th><th>What it can do</th></tr></thead><tbody>${open.map(p => `<tr><td>${esc(p.page)}</td><td>${esc(p.access).replace(/ \(sensitive\)/g, ' <em class="s">sensitive</em>')}</td></tr>`).join("")}</tbody></table>` : ""}
${closed.length ? `<p class="none"><b>No access:</b> ${closed.map(p => esc(p.page)).join(", ")}</p>` : ""}
${b.warnings.length ? `<div class="warn"><b>Separation of duties</b><ul>${b.warnings.map(w => `<li>${esc(w)}</li>`).join("")}</ul></div>` : ""}</section>`;
  };
  res.type("html").send(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Access list</title><style>
@page{size:A4;margin:12mm}body{font:10pt/1.4 system-ui,sans-serif;color:#111;margin:0 auto;max-width:186mm;padding:4mm}h1{font-size:15pt;margin:0 0 1mm;text-wrap:balance}
h2{font-size:12pt;margin:6mm 0 2mm;padding-bottom:1mm;border-bottom:.5mm solid #111}h3{font-size:11pt;margin:0 0 1mm}h3 span{font-weight:400;color:#555}
p{margin:0 0 1.5mm}.lead{color:#444;margin-bottom:4mm}.note{color:#444;font-style:italic}.none{color:#555}
section.login{break-inside:avoid-page;margin:0 0 5mm;padding:0 0 3mm;border-bottom:.2mm solid #ccc}
table{width:100%;border-collapse:collapse;margin:1mm 0 2mm}th,td{text-align:left;padding:.8mm 1.5mm;border-bottom:.2mm solid #ddd;vertical-align:top}th{font-weight:600;border-bottom:.3mm solid #111}td:first-child{width:38%}
em.s{font-style:normal;font-size:8pt;font-weight:600;color:#b42318;border:.2mm solid #b42318;border-radius:1mm;padding:0 .8mm;margin-left:.5mm}
.warn{border-left:1mm solid #b54708;padding:1mm 2mm;background:#fffaeb}.warn ul{margin:1mm 0 0;padding-left:5mm}
.locked li{margin-bottom:1mm}.foot{margin-top:6mm;color:#444}
@media (max-width:600px){body{font-size:11pt;padding:3mm}td:first-child{width:auto}th,td{display:block;border:0;padding:.5mm 0}tr{display:block;border-bottom:.2mm solid #ddd;padding:1mm 0}thead{display:none}}
@media print{body{padding:0;max-width:none}}
</style></head><body><h1>Access list</h1><p class="lead">Who can do what in ${esc(SOFTWARE_NAME)}: ${blocks.length} login${blocks.length === 1 ? "" : "s"}, grouped by role. "Sensitive" marks deleting, approving, cost figures, overrides, payroll and purchase approval and reversals.</p>
${groups.map(g => `<h2>${esc(g.title)} · ${g.list.length} login${g.list.length === 1 ? "" : "s"}</h2>${g.list.map(block).join("")}`).join("")}
<h2>Always the admin's</h2><p>Never in a bundle, whatever the role:</p><ul class="locked">${LOCKED.map(l => `<li><b>${esc(l.what)}</b>. ${esc(l.why)}</li>`).join("")}</ul>
<p class="foot">Printed ${esc(printed)} (Nepal time) by ${esc(req.user?.username)}.</p>
</body></html>`);
});

export default router;
