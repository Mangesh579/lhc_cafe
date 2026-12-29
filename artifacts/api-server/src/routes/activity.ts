// Build 12 (owner's brief 2026-12-20, migration 063): Users > Activity, who did what, by person and by page. The admin's
// only (fixed in code, shown under "Always the admin's"). It reads activity_log and, merged by time, the sign-ins and the
// changes to users and page access that audit_log already holds (they are never copied). "What changed" comes from
// row_history (migration 056) when that table keeps the record. Nothing here writes, except the download, which logs itself.
import { Router } from "express";
import type { Response } from "express";
import { db } from "@workspace/db";
import { sql, type SQL } from "drizzle-orm";
import { authenticate, requireAdmin, type AuthRequest } from "../middlewares/auth";
import { nepalDay, isDay, dayRangeUtc } from "../lib/ledgerData";
import { logActivity, PAGE_NAME, pageName, bsDay } from "../lib/activity";
import { ACTIONS, loadState, isCustomRole, roleLabelIn } from "../lib/access";

const router = Router();
async function rows(q: SQL): Promise<any[]> { const r: any = await db.execute(q); return r.rows ?? r; }
const NEPAL = sql`interval '5 hours 45 minutes'`;

// audit_log facts shown here: sign-ins, and changes to users and page access
const SIGN_INS = ["login", "login_failed", "sulimha ird login", "sulimha ird login failed", "sulimha ird login refused", "login refused", "password_changed"];
const ACCESS = ["user_created", "user_changed", "user_disabled", "user_enabled", "user_deleted", "password_reset", "page access changed"];
const auditWhat = sql`CASE a.action
    WHEN 'login' THEN 'Signed in'
    WHEN 'sulimha ird login' THEN 'Signed in (IRD officer)'
    WHEN 'login_failed' THEN 'Tried to sign in with a wrong password'
    WHEN 'sulimha ird login failed' THEN 'Tried to sign in to the IRD officer login with a wrong password'
    WHEN 'sulimha ird login refused' THEN 'Tried to sign in after the IRD login''s last day'
    WHEN 'password_changed' THEN 'Changed their own password'
    WHEN 'password_reset' THEN 'Reset the password of ' || COALESCE(a.ref, 'a user')
    WHEN 'user_created' THEN 'Added user ' || COALESCE(a.ref, '') || COALESCE(' (' || a.detail || ')', '')
    WHEN 'user_changed' THEN 'Changed user ' || COALESCE(a.ref, '') || COALESCE(': ' || a.detail, '')
    WHEN 'user_disabled' THEN 'Turned off user ' || COALESCE(a.ref, '')
    WHEN 'user_enabled' THEN 'Turned on user ' || COALESCE(a.ref, '') || ' again'
    WHEN 'login refused' THEN 'Was refused at sign-in' || COALESCE(': ' || a.detail, '')
    WHEN 'user_deleted' THEN 'Deleted user ' || COALESCE(a.ref, '')
    ELSE 'Changed page access' || COALESCE(': ' || a.detail, '') END`;
// the kinds of the filter; every line has one
const KINDS = ["added", "changed", "deleted", "approved", "exported", "printed", "opened", "refused", "signins", "access"] as const;
const activityKind = sql`CASE WHEN l.outcome = 'refused' THEN 'refused' WHEN l.action = 'view' THEN 'opened' WHEN l.action = 'add' THEN 'added'
    WHEN l.action = 'delete' THEN 'deleted' WHEN l.action = 'approve' THEN 'approved' WHEN l.action = 'export' THEN 'exported'
    WHEN l.action = 'print' THEN 'printed' ELSE 'changed' END`;
const auditKind = sql`CASE WHEN a.action IN ('login_failed', 'sulimha ird login failed', 'sulimha ird login refused', 'login refused') THEN 'refused'
    WHEN a.action IN (${sql.join(SIGN_INS.map(s => sql`${s}`), sql`, `)}) THEN 'signins' ELSE 'access' END`;

type Filter = { from: string; to: string; user?: string; page?: string; kind?: string; q?: string };
function filterOf(req: AuthRequest): Filter {
  const t = nepalDay(new Date()), qy = req.query;
  const from = isDay(qy.from) ? String(qy.from) : t, to = isDay(qy.to) ? String(qy.to) : from;
  return { from: from <= to ? from : to, to: from <= to ? to : from, user: qy.user ? String(qy.user).slice(0, 60) : undefined,
    page: qy.page ? String(qy.page).slice(0, 40) : undefined, kind: KINDS.includes(String(qy.kind) as any) ? String(qy.kind) : undefined,
    q: qy.q ? String(qy.q).trim().slice(0, 100) : undefined };
}
// one query over both tables: each side keeps to its own index on at (activity_log also (user_id, at) and (page, at))
function linesSql(f: Filter) {
  const start = dayRangeUtc(f.from).from, end = dayRangeUtc(f.to).to;
  const like = f.q ? `%${f.q.replace(/[\\%_]/g, m => `\\${m}`)}%` : null;
  const act: SQL[] = [sql`l.at >= ${start}`, sql`l.at < ${end}`];
  if (f.user) act.push(sql`l.username = ${f.user}`);
  if (f.page) act.push(sql`l.page = ${f.page}`);
  if (f.kind) act.push(sql`${activityKind} = ${f.kind}`);
  if (like) act.push(sql`l.what ILIKE ${like}`);
  const aud: SQL[] = [sql`a.at >= ${start}`, sql`a.at < ${end}`, sql`a.action IN (${sql.join([...SIGN_INS, ...ACCESS].map(s => sql`${s}`), sql`, `)})`];
  if (f.user) aud.push(sql`a.username = ${f.user}`);
  if (f.page && f.page !== "users") aud.push(sql`false`);
  if (f.kind) aud.push(sql`${auditKind} = ${f.kind}`);
  if (like) aud.push(sql`${auditWhat} ILIKE ${like}`);
  return sql`SELECT 'a' AS src, l.id::text AS id, l.at, l.username, l.role, l.page, l.action, l.outcome, l.what, l.ref_type, l.ref_id, l.count, l.ip, ${activityKind} AS kind
      FROM activity_log l WHERE ${sql.join(act, sql` AND `)}
    UNION ALL
    SELECT 'u', a.id::text, a.at, a.username, CASE WHEN a.action IN ('login', 'sulimha ird login') THEN substring(a.detail FROM '^role (\\S+)') END, 'users', a.action,
      CASE WHEN a.action IN ('login_failed', 'sulimha ird login failed', 'sulimha ird login refused') THEN 'refused' ELSE 'done' END, ${auditWhat}, NULL, NULL, 1, a.ip, ${auditKind}
      FROM audit_log a WHERE ${sql.join(aud, sql` AND `)}`;
}
// Build 14: a custom role ("custom:<id>") is shown by its name; built-in keys go to the screen as before
async function named<T extends { role?: unknown }>(xs: T[]): Promise<T[]> {
  if (!xs.some(x => isCustomRole(String(x.role ?? "")))) return xs;
  const s = await loadState();
  return xs.map(x => (isCustomRole(String(x.role ?? "")) ? { ...x, role: roleLabelIn(s, String(x.role)) } : x));
}
const lineOut = (x: any) => ({ key: `${x.src}${x.id}`, at: new Date(x.at).toISOString(), day: nepalDay(new Date(x.at)), username: x.username, role: x.role,
  page: x.page, pageName: x.page ? pageName(x.page) : null, action: x.action, actionName: x.src === "a" ? ACTIONS[x.action]?.label ?? x.action : null,
  outcome: x.outcome, kind: x.kind, what: x.what, count: Number(x.count) });

// ── By person: every login with its last time seen and today's actions ──
router.get("/activity/people", authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  const { from, to } = dayRangeUtc(nepalDay(new Date()));
  const list = await rows(sql`SELECT u.id, u.username, u.role,
      GREATEST((SELECT max(at) FROM activity_log l WHERE l.user_id = u.id), (SELECT max(at) FROM audit_log a WHERE a.username = u.username AND a.action IN ('login', 'sulimha ird login'))) AS last_seen,
      (SELECT count(*)::int FROM activity_log l WHERE l.user_id = u.id AND l.at >= ${from} AND l.at < ${to} AND l.outcome = 'done' AND l.action <> 'view') AS today,
      (SELECT count(*)::int FROM activity_log l WHERE l.user_id = u.id AND l.at >= ${from} AND l.at < ${to} AND l.outcome = 'refused') AS refused_today
    FROM users u ORDER BY last_seen DESC NULLS LAST, u.username`);
  res.json({ today: nepalDay(new Date()), people: await named(list.map(p => ({ id: p.id, username: p.username, role: p.role, lastSeen: p.last_seen ? new Date(p.last_seen).toISOString() : null, today: p.today, refusedToday: p.refused_today }))) });
});

// ── By page: the pages with today's changes (the users page also counts the sign-ins and access changes) ──
router.get("/activity/pages", authenticate, requireAdmin, async (_req: AuthRequest, res: Response): Promise<void> => {
  const { from, to } = dayRangeUtc(nepalDay(new Date()));
  const counts = await rows(sql`SELECT page, count(*) FILTER (WHERE outcome = 'done' AND action <> 'view')::int AS changes, count(*) FILTER (WHERE outcome = 'refused')::int AS refused,
      count(DISTINCT username)::int AS people FROM activity_log WHERE at >= ${from} AND at < ${to} AND page IS NOT NULL GROUP BY page`);
  const [u] = await rows(sql`SELECT count(*)::int AS n FROM audit_log WHERE at >= ${from} AND at < ${to} AND action IN (${sql.join(ACCESS.map(s => sql`${s}`), sql`, `)})`);
  const by = new Map(counts.map(c => [c.page, c]));
  res.json({ today: nepalDay(new Date()), pages: Object.keys(PAGE_NAME).map(k => {
    const c = by.get(k);
    return { page: k, name: PAGE_NAME[k], changes: (c?.changes ?? 0) + (k === "users" ? Number(u?.n ?? 0) : 0), refused: c?.refused ?? 0, people: c?.people ?? 0 };
  }) });
});

// ── the lines, newest first, 50 a page, with each day's count for the headings ──
router.get("/activity/lines", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const f = filterOf(req), limit = 50, page = Math.max(1, Math.min(100000, parseInt(String(req.query.p ?? "1"), 10) || 1));
  const base = linesSql(f);
  const [list, days] = await Promise.all([
    rows(sql`SELECT * FROM (${base}) x ORDER BY at DESC, src, id::bigint DESC LIMIT ${limit} OFFSET ${(page - 1) * limit}`),
    rows(sql`SELECT to_char((at AT TIME ZONE 'UTC') + ${NEPAL}, 'YYYY-MM-DD') AS day, count(*)::int AS n FROM (${base}) x GROUP BY 1 ORDER BY 1 DESC`),
  ]);
  const total = days.reduce((s, d) => s + d.n, 0);
  res.json({ filter: f, page, pageSize: limit, total, pages: Math.max(1, Math.ceil(total / limit)), days: days.map(d => ({ day: d.day, bs: bsDay(d.day), n: d.n })), lines: await named(list.map(lineOut)) });
});

// ── one line: the record and "what changed" ──
// the record behind ref_type, for a link while it still exists, and its table in row_history (when that table keeps one)
const REF: Record<string, { table: string; key?: string }> = {
  booking: { table: "hotel_reservations" }, room: { table: "hotel_rooms", key: "table_id" }, charge_item: { table: "hotel_charge_items" },
  room_type: { table: "hotel_room_types" }, season: { table: "hotel_seasons" }, channel: { table: "hotel_channels" }, rate: { table: "hotel_rates" },
  hotel_settlement: { table: "hotel_platform_settlements" }, device_settlement: { table: "hotel_device_settlements" }, cash_count: { table: "hotel_cash_counts" },
  hotel_invoice: { table: "hotel_invoices" }, menu_item: { table: "menu_items" }, ingredient: { table: "inventory_items" }, supplier: { table: "suppliers" },
  purchase_bill: { table: "purchase_bills" }, expense: { table: "expenses" }, customer: { table: "customers" }, order: { table: "orders" }, user: { table: "users" },
  employee: { table: "employees" }, equipment: { table: "equipment" }, table: { table: "cafe_tables" }, journal: { table: "journal_entries" }, accountant_question: { table: "accountant_questions" },
};
const HIDDEN = /^(id|password_hash|token_version|token_hash|updated_at|updated_by|created_at|created_by)$/;
const show = (v: unknown) => (v == null || v === "" ? "none" : typeof v === "boolean" ? (v ? "yes" : "no") : typeof v === "object" ? JSON.stringify(v) : String(v));
router.get("/activity/lines/:key", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const m = /^([au])(\d+)$/.exec(String(req.params.key));
  if (!m) { res.status(404).json({ error: "That line was not found." }); return; }
  const id = m[2];
  const [x] = m[1] === "a"
    ? await rows(sql`SELECT 'a' AS src, l.id::text AS id, l.at, l.username, l.role, l.page, l.action, l.outcome, l.what, l.ref_type, l.ref_id, l.count, l.ip, ${activityKind} AS kind FROM activity_log l WHERE l.id = ${id}`)
    : await rows(sql`SELECT * FROM (${linesSql({ from: "2000-01-01", to: "2999-12-31" })}) x WHERE src = 'u' AND id = ${id}`);
  if (!x) { res.status(404).json({ error: "That line was not found." }); return; }
  const ref = x.ref_type ? REF[x.ref_type] : undefined;
  let exists: boolean | null = null;
  if (ref && x.ref_id) {
    const [r] = await rows(sql`SELECT 1 AS ok FROM ${sql.identifier(ref.table)} WHERE ${sql.identifier(ref.key ?? "id")}::text = ${String(x.ref_id)} LIMIT 1`).catch(() => []);
    exists = !!r;
  }
  // row_history rows the same person's request wrote just before the line (the line is written after the commit)
  const at = new Date(x.at);
  const hist = x.src !== "a" ? [] : await rows(sql`SELECT table_name, row_key, operation, old_row, new_row FROM row_history
      WHERE changed_by = ${x.username} AND (changed_at AT TIME ZONE current_setting('TimeZone')) BETWEEN ${new Date(at.getTime() - 30_000)} AND ${new Date(at.getTime() + 1_000)}
      ${ref && x.ref_id ? sql`AND table_name = ${ref.table} AND row_key = ${String(x.ref_id)}` : sql``} ORDER BY id LIMIT 10`).catch(() => []);
  const changed = hist.flatMap(h => {
    if (h.operation === "DELETE") return [{ field: "the whole record", from: "kept in the history", to: "removed" }];
    const o = h.old_row ?? {}, n = h.new_row ?? {};
    return Object.keys(n).filter(k => !HIDDEN.test(k) && JSON.stringify(o[k]) !== JSON.stringify(n[k])).map(k => ({ field: k.replace(/_pct$/, " %").replace(/_id$/, "").replace(/_/g, " "), from: show(o[k]), to: show(n[k]) }));
  });
  res.json({ ...(await named([lineOut(x)]))[0], ip: x.ip, record: x.ref_type ? { type: x.ref_type, id: x.ref_id, exists } : null, changed });
});

// ── the download: CSV or a printable A4 page, the same columns, the filter at the top; it logs itself ──
const KIND_NAME: Record<string, string> = { added: "Added", changed: "Changed", deleted: "Deleted", approved: "Approved", exported: "Exported", printed: "Printed", opened: "Opened", refused: "Not allowed", signins: "Sign-ins", access: "Access changes" };
const nepalTime = (d: Date) => new Date(d.getTime() + 345 * 60_000).toISOString().slice(11, 16);
function filterWords(f: Filter) {
  return [`${bsDay(f.from)}${f.to !== f.from ? ` to ${bsDay(f.to)}` : ""}`, f.user ? `person ${f.user}` : null, f.page ? `page ${pageName(f.page)}` : null,
    f.kind ? `kind ${KIND_NAME[f.kind]}` : null, f.q ? `search "${f.q}"` : null].filter(Boolean).join(", ");
}
const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : "") + s.replace(/"/g, '""')}"` : s; };
const esc = (v: unknown) => String(v ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const MAX_DOWNLOAD = 20000;
router.get("/activity/download", authenticate, requireAdmin, async (req: AuthRequest, res: Response): Promise<void> => {
  const f = filterOf(req), print = req.query.format === "print";
  const list = await named((await rows(sql`SELECT * FROM (${linesSql(f)}) x ORDER BY at DESC, src, id::bigint DESC LIMIT ${MAX_DOWNLOAD + 1}`)).map(lineOut));
  const cut = list.length > MAX_DOWNLOAD; if (cut) list.pop();
  const head = ["Date", "Time", "Person", "Role", "Page", "What", "Outcome"];
  const cells = (l: ReturnType<typeof lineOut>) => [bsDay(l.day), nepalTime(new Date(l.at)), l.username ?? "", l.role ?? "", l.pageName ?? "", l.what, l.outcome === "refused" ? "Not allowed" : "Done"];
  logActivity(req, { page: "users", action: print ? "print" : "export", what: `${print ? "Printed" : "Downloaded"} the activity log (${filterWords(f)}): ${list.length} line${list.length === 1 ? "" : "s"}${cut ? `, the first ${MAX_DOWNLOAD}` : ""}` });
  res.setHeader("Cache-Control", "no-store");
  if (!print) {
    const name = `activity-${f.from}${f.to !== f.from ? `-to-${f.to}` : ""}.csv`;
    res.setHeader("Content-Disposition", `attachment; filename="${name}"`);
    res.setHeader("Access-Control-Expose-Headers", "Content-Disposition");
    res.type("text/csv").send("\uFEFF" + [`Activity log: ${filterWords(f)}${cut ? ` (first ${MAX_DOWNLOAD} lines)` : ""}`, head.join(","), ...list.map(l => cells(l).map(csvCell).join(","))].join("\r\n"));
    return;
  }
  res.type("html").send(`<!doctype html><html><head><meta charset="utf-8"><title>Activity log</title><style>
@page{size:A4;margin:12mm}body{font:10pt/1.35 system-ui,sans-serif;color:#111;margin:0}h1{font-size:14pt;margin:0 0 2mm}p{margin:0 0 4mm;color:#444}
table{width:100%;border-collapse:collapse}th,td{text-align:left;padding:1.2mm 1.5mm;border-bottom:.2mm solid #ccc;vertical-align:top}th{font-weight:600;border-bottom:.4mm solid #111}
thead{display:table-header-group}tr{break-inside:avoid}td.n{white-space:nowrap;font-variant-numeric:tabular-nums}.r{color:#b42318;font-weight:600}
</style></head><body><h1>Activity log</h1><p>${esc(filterWords(f))} · ${list.length} line${list.length === 1 ? "" : "s"}${cut ? ` (the first ${MAX_DOWNLOAD})` : ""} · printed ${esc(bsDay(nepalDay(new Date())))} ${nepalTime(new Date())} by ${esc(req.user?.username)}</p>
<table><thead><tr>${head.map(h => `<th>${h}</th>`).join("")}</tr></thead><tbody>${list.map(l => { const c = cells(l);
  return `<tr><td class="n">${esc(c[0])}</td><td class="n">${c[1]}</td><td>${esc(c[2])}</td><td>${esc(c[3])}</td><td>${esc(c[4])}</td><td>${esc(c[5])}</td><td${l.outcome === "refused" ? ' class="r"' : ""}>${c[6]}</td></tr>`; }).join("")}</tbody></table>
</body></html>`);
});

export default router;
