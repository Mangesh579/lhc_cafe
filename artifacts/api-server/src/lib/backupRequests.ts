// Build 3 Part C (procedure 6 ड, 6 ग (1), 8 घ): "Back up now" and the fiscal-year archive, without the API ever holding the
// dump tool's rights. The API only writes one small JSON file into BACKUP_REQUEST_DIR; root's cron runs
// scripts/server/backup-requests.sh every minute, which reads it, accepts only the two fixed types, runs backups.sh and
// writes result.json. Nothing a user types ever reaches a command: the body is { type } and nothing else.
// Files in the folder (all written whole, then renamed or linked into place):
//   request.json  pending: { id, type, user, requestedAt[, fyLabel] }   (the API writes it; never a second one)
//   running.json  the watcher renamed request.json to this while backups.sh runs
//   result.json   the last result: { id, type, user, status: "ok" | "failed", at, file, size, error[, fyLabel] }
import { existsSync, readFileSync, writeFileSync, linkSync, unlinkSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { fiscalLabel } from "./fiscal";
import { isDemo } from "./demo";

export const BACKUP_TYPES = ["regular", "fiscal_year"] as const;
export type BackupType = (typeof BACKUP_TYPES)[number];
const PROD_DIR = "/mnt/e/lhc_cafe/backup_requests";

export class BackupError extends Error { constructor(public status: number, msg: string) { super(msg); } }

// BACKUP_REQUEST_DIR, else the folder next to the backup stamp (production /mnt/e/lhc_cafe/backup_requests; the demo's own
// stamp folder). The demo never uses production's folder.
export function requestDir(): string | null {
  const stamp = process.env.BACKUP_STAMP_PATH;
  const d = process.env.BACKUP_REQUEST_DIR || (stamp ? join(dirname(stamp), "backup_requests") : "");
  if (!d) return null;
  if (isDemo() && d.replace(/\/+$/, "") === PROD_DIR) return null;
  return d;
}

// The Nepali fiscal year as the archive folder name: 2083/84 -> 2083-84 (backups.sh checks ^[0-9]{4}-[0-9]{2}$ again)
export const fyLabel = (at: Date = new Date()) => fiscalLabel(at).replace("/", "-");

const readJson = (p: string) => { try { return JSON.parse(readFileSync(p, "utf8")); } catch { return null; } };

// The stamp backups.sh writes: line 1 the time (ISO), line 2 the dump's file name, line 3 its size in bytes (older stamps
// have only the time)
export function readStamp(): { at: string | null; file: string | null; size: number | null } | null {
  const p = process.env.BACKUP_STAMP_PATH;
  if (!p || !existsSync(p)) return null;
  try {
    const [t, file, size] = readFileSync(p, "utf8").split(/\r?\n/).map(s => s.trim());
    const at = new Date(t);
    return { at: isNaN(at.getTime()) ? statSync(p).mtime.toISOString() : at.toISOString(), file: file || null, size: size && /^\d+$/.test(size) ? Number(size) : null };
  } catch { return null; }
}

// Only { type: "regular" | "fiscal_year" }: any other key or value is refused
export function parseBody(body: unknown): BackupType {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new BackupError(400, "Send { type: \"regular\" } or { type: \"fiscal_year\" }.");
  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== "type") throw new BackupError(400, "Only the field type is accepted.");
  const t = (body as any).type;
  if (!BACKUP_TYPES.includes(t)) throw new BackupError(400, "type must be regular or fiscal_year.");
  return t;
}

export function backupStatus() {
  const dir = requestDir();
  const base = { configured: !!dir, fyLabel: fyLabel(), stamp: readStamp() };
  if (!dir) return { ...base, pending: null, running: null, last: null };
  return { ...base, pending: readJson(join(dir, "request.json")), running: readJson(join(dir, "running.json")), last: readJson(join(dir, "result.json")) };
}

// Writes request.json, refused while one is pending or running. The file appears whole: written to a temporary name, then
// hard-linked to request.json (which fails if it exists, so two clicks at once cannot both win).
export function requestBackup(type: BackupType, user: string, now: Date = new Date()) {
  const dir = requestDir();
  if (!dir) throw new BackupError(503, "Backups from the app are not set up on this server (BACKUP_REQUEST_DIR or BACKUP_STAMP_PATH is missing).");
  const req = join(dir, "request.json"), run = join(dir, "running.json");
  if (existsSync(run)) throw new BackupError(409, "A backup is running now. Wait for its result.");
  if (existsSync(req)) throw new BackupError(409, "A backup is already waiting to start (the server checks every minute).");
  const body: Record<string, string> = { id: randomUUID(), type, user, requestedAt: now.toISOString() };
  if (type === "fiscal_year") body.fyLabel = fyLabel(now);
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, `.request-${body.id}.tmp`);
  writeFileSync(tmp, JSON.stringify(body) + "\n", { mode: 0o640 });
  try { linkSync(tmp, req); }
  catch (e: any) { if (e?.code === "EEXIST") throw new BackupError(409, "A backup is already waiting to start (the server checks every minute)."); throw e; }
  finally { try { unlinkSync(tmp); } catch { /* gone already */ } }
  return body;
}
