// IRD (migration 033): one line in the insert-only audit_log. It never throws: a failed write is logged and the action it
// records (a login, a user change, a VAT switch) still goes through. Always written outside the caller's transaction.
import { db, auditLogTable } from "@workspace/db";
import { logger } from "./logger";

export async function audit(e: { username?: string | null; action: string; ref?: string | null; detail?: string | null; ip?: string | null }): Promise<void> {
  try {
    await db.insert(auditLogTable).values({ username: e.username ?? null, action: e.action, ref: e.ref ?? null, detail: e.detail?.slice(0, 500) ?? null, ip: e.ip ?? null });
  } catch (err) {
    logger.error({ err, action: e.action }, "audit log write failed");
  }
}
