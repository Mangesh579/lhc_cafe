import type { Response } from "express";
import { logger } from "./logger";

// A real server failure (fix-failed-loads): the cause goes to the server log with what was being done,
// the person gets a plain sentence that says what to do; the database's own text never reaches them.
export function serverError(res: Response, err: unknown, doing: string, message: string, ctx: Record<string, unknown> = {}): void {
  logger.error({ err, ...ctx }, `${doing} failed`);
  if (!res.headersSent) res.status(500).json({ error: message });
}
