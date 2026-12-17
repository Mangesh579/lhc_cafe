// Build 4 / B4 Part A (migration 056): who changed a hotel or Sulimha row. The row_history trigger reads
// current_setting('app.user', true); txAs() sets it with set_config(..., true) at the start of the transaction, so it lasts
// for that transaction only and never leaks to another request on a pooled connection.
// The user comes from the request: actorContext (mounted on /hotel in routes/index.ts) keeps the request in an
// AsyncLocalStorage, and authenticate fills req.user on that same object. A job passes its own name as the fallback.
// Café and LHC code never calls txAs, so their transactions are as before.
import { AsyncLocalStorage } from "node:async_hooks";
import type { NextFunction, Request, Response } from "express";
import { db } from "@workspace/db";
import { sql } from "drizzle-orm";

const als = new AsyncLocalStorage<Request>();

export function actorContext(req: Request, _res: Response, next: NextFunction): void {
  als.run(req, next);
}

export function currentActor(): string | undefined {
  return (als.getStore() as { user?: { username?: string } } | undefined)?.user?.username;
}

export async function setActor(tx: { execute: (q: any) => Promise<unknown> }, user: string | null | undefined): Promise<void> {
  if (user) await tx.execute(sql`SELECT set_config('app.user', ${user}, true)`);
}

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

// db.transaction with app.user set first (the request's user, else the fallback)
export function txAs<T>(fn: (tx: Tx) => T | PromiseLike<T>, fallback?: string): Promise<Awaited<T>> {
  const user = currentActor() ?? fallback;
  return db.transaction(async (tx): Promise<Awaited<T>> => { await setActor(tx, user); return await fn(tx); }) as Promise<Awaited<T>>;
}
