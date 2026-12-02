// IRD (migration 033): one line in the insert-only audit_log. A failure to write it never stops the action it records
// (it is logged instead), except where a caller passes its own transaction.
import { db, auditLogTable } from "@workspace/db";
import { logger } from "./logger";

export async function audit(e: { username?: string | null; action: string; ref?: string | null; detail?: string | null; ip?: string | null }, ex: any = db): Promise<void> {
  const row = { username: e.username ?? null, action: e.action, ref: e.ref ?? null, detail: e.detail?.slice(0, 500) ?? null, ip: e.ip ?? null };
  if (ex !== db) { await ex.insert(auditLogTable).values(row); return; }
  try { await db.insert(auditLogTable).values(row); } catch (err) { logger.error({ err, action: e.action }, "audit log write failed"); }
}
