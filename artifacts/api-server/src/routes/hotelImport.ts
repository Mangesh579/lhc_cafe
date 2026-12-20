// Import reservations from the owner's sheet (migration 040; owner's approval, 2026-12-03). Admin only.
// 1. Dry run: the .xlsx is read (Confirmed tab, header row 3, data from row 167) and kept as a draft batch; the report shows
//    the counts, the rows to review, duplicates, clashes and the rows skipped because their check-out is before today.
//    Nothing is written to the bookings.
// 2. The admin resolves the review items: a room type or channel for unknown text (remembered for next time), a guest's name
//    or an amount typed on a row, or skipping a row.
// 3. Confirm: the ready rows become confirmed bookings and the red rows cancelled history, marked "imported" and audited.
//    Never a payment, deposit or invoice.
import { txAs } from "../lib/actor";
import express, { Router } from "express";
import type { Response } from "express";
import { createHash } from "node:crypto";
import { db, hotelImportBatchesTable, hotelImportMappingsTable, hotelReservationsTable, hotelChannelsTable, hotelRoomTypesTable } from "@workspace/db";
import { desc, eq } from "drizzle-orm";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { nepalDay } from "../lib/ledgerData";
import { HotelError, resEvent } from "../lib/hotel";
import { readSheet, buildPlan, ImportError, type Override } from "../lib/sheetImport";
import { resolveGuest, saveReservation } from "./hotel";
import { audit } from "../lib/audit";
import { logActivity } from "../lib/activity";

const router = Router();
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
const idOf = (raw: string | string[]) => parseInt(Array.isArray(raw) ? raw[0] : raw, 10);
const today = () => nepalDay(new Date());
const log = (req: AuthRequest, action: string, ref: string, detail: Record<string, unknown>) =>
  audit({ username: userOf(req), action, ref, detail: JSON.stringify(detail), ip: req.ip ?? null });
async function run(res: Response, fn: () => Promise<unknown>, status = 200) {
  try { const out = await fn(); if (!res.headersSent) res.status(status).json(out); }
  catch (e: any) {
    if (e instanceof ImportError || e instanceof HotelError) { res.status(e.status).json({ error: e.message }); return; }
    throw e;
  }
}
async function batchOf(ex: any, id: number, lock = false) {
  const q = ex.select().from(hotelImportBatchesTable).where(eq(hotelImportBatchesTable.id, id));
  const [b] = lock ? await q.for("update") : await q;
  if (!b) throw new ImportError("That import was not found.", 404);
  return b;
}
const report = async (ex: any, b: any) => ({ batchId: b.id, fileName: b.fileName, sheet: b.sheet, startRow: b.startRow, columns: b.columns, status: b.status, result: b.result, overrides: b.overrides,
  ...(await buildPlan(ex, { id: b.id, rows: b.rows, overrides: b.overrides ?? {} }, today())) });

// The past imports
router.get("/hotel/import", authenticate, async (_req: AuthRequest, res: Response): Promise<void> => {
  res.json(await db.select({ id: hotelImportBatchesTable.id, fileName: hotelImportBatchesTable.fileName, status: hotelImportBatchesTable.status, result: hotelImportBatchesTable.result,
    createdBy: hotelImportBatchesTable.createdBy, createdAt: hotelImportBatchesTable.createdAt, confirmedAt: hotelImportBatchesTable.confirmedAt }).from(hotelImportBatchesTable).orderBy(desc(hotelImportBatchesTable.id)).limit(20));
});

// 1. Dry run: the file as the request body (raw .xlsx); ?name=…&sheet=Confirmed&headerRow=3&startRow=167
router.post("/hotel/import/dry-run", authenticate, express.raw({ type: () => true, limit: "5mb" }), async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const body = (req as any).body as Buffer;
    if (!Buffer.isBuffer(body) || !body.length) throw new ImportError("Choose the .xlsx file.");
    const num = (v: unknown, d: number) => { const n = Number(v); return Number.isInteger(n) && n > 0 && n < 100000 ? n : d; };
    const sheet = await readSheet(body, { sheet: req.query.sheet ? String(req.query.sheet).slice(0, 60) : "Confirmed", headerRow: num(req.query.headerRow, 3), startRow: num(req.query.startRow, 167) });
    const [b] = await db.insert(hotelImportBatchesTable).values({ fileName: String(req.query.name ?? "sheet.xlsx").slice(0, 120), fileSha256: createHash("sha256").update(body).digest("hex"),
      sheet: sheet.sheet, startRow: sheet.startRow, columns: sheet.columns, rows: sheet.rows, createdBy: userOf(req) }).returning();
    await log(req, "hotel import dry run", `hotel_import_batches#${b.id}`, { file: b.fileName, rows: sheet.rows.length });
    logActivity(req, { what: `Read the booking sheet ${b.fileName} (sheet ${sheet.sheet}, ${sheet.rows.length} row${sheet.rows.length === 1 ? "" : "s"} from row ${sheet.startRow}) for a trial import`, refType: "hotel_import", refId: b.id });
    return { ...(await report(db, b)), headers: sheet.headers };
  }, 201);
});

router.get("/hotel/import/:id", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => report(db, await batchOf(db, idOf(req.params.id))));
});

// 2a. A fix on one row: the guest's name, the amount in USD, or skip it (null clears a fix)
router.patch("/hotel/import/:id/rows/:row", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const id = idOf(req.params.id), row = String(idOf(req.params.row)), b0 = req.body ?? {};
    const fix: Override = {};
    if (b0.guestName != null && String(b0.guestName).trim()) fix.guestName = String(b0.guestName).trim().slice(0, 120);
    if (b0.amountUsd != null && b0.amountUsd !== "") { const n = Number(b0.amountUsd); if (!(n >= 0 && n < 1000000)) throw new ImportError("Enter the amount in USD (0 or more)."); fix.amountUsd = Math.round(n * 100) / 100; }
    if (b0.skip === true) fix.skip = true;
    const b = await txAs(async (tx) => {
      const cur = await batchOf(tx, id, true);
      if (cur.status !== "draft") throw new ImportError("This import is already confirmed.", 409);
      if (!(cur.rows as any[]).some(r => String(r.row) === row)) throw new ImportError(`Row ${row} is not in this import.`, 404);
      const overrides = { ...(cur.overrides as Record<string, Override>) };
      if (Object.keys(fix).length) overrides[row] = { ...(overrides[row] ?? {}), ...fix }; else delete overrides[row];
      const [u] = await tx.update(hotelImportBatchesTable).set({ overrides }).where(eq(hotelImportBatchesTable.id, id)).returning();
      return u;
    });
    await log(req, "hotel import row fixed", `hotel_import_batches#${id}`, { row, ...fix });
    const fixText = [fix.guestName ? `guest ${fix.guestName}` : null, fix.amountUsd != null ? `USD ${fix.amountUsd}` : null, fix.skip ? "skipped" : null].filter(Boolean).join(", ");
    logActivity(req, { what: `${fixText ? "Fixed" : "Cleared the fix on"} row ${row} of the sheet ${b.fileName}${fixText ? `: ${fixText}` : ""}`, refType: "hotel_import", refId: id });
    return report(db, b);
  });
});

// 2b. A choice for unknown text, remembered: { kind: "room", sourceText, roomTypeId } or { kind: "platform", sourceText, code }
router.put("/hotel/import/mappings", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  await run(res, async () => {
    const b = req.body ?? {}, kind = b.kind === "platform" ? "platform" : b.kind === "room" ? "room" : null;
    const sourceText = String(b.sourceText ?? "").trim().toLowerCase().slice(0, 120);
    if (!kind || !sourceText) throw new ImportError("Send the kind (room or platform) and the text.");
    let target: Record<string, unknown>;
    if (kind === "room") {
      const [t] = await db.select().from(hotelRoomTypesTable).where(eq(hotelRoomTypesTable.id, Number(b.roomTypeId)));
      if (!t) throw new ImportError("Choose a room type.");
      target = { roomTypeId: t.id, name: t.name };
    } else {
      const [c] = await db.select().from(hotelChannelsTable).where(eq(hotelChannelsTable.code, String(b.code ?? "")));
      if (!c?.active) throw new ImportError("Choose a channel.");
      target = { code: c.code, name: c.name };
    }
    await db.insert(hotelImportMappingsTable).values({ kind, sourceText, target, createdBy: userOf(req) })
      .onConflictDoUpdate({ target: [hotelImportMappingsTable.kind, hotelImportMappingsTable.sourceText], set: { target, updatedBy: userOf(req), updatedAt: new Date() } });
    await log(req, "hotel import mapping", `hotel_import_mappings:${kind}`, { sourceText, target });
    logActivity(req, { what: `Set the sheet import to read "${sourceText}" as ${kind === "room" ? "room type" : "channel"} ${target.name}` });
    return { kind, sourceText, target };
  });
});

// 3. Confirm: the ready rows become bookings, the red rows cancelled history. Each row in its own savepoint: one that fails
//    (for example a platform reference entered meanwhile) is reported and the others go in. Once only.
router.post("/hotel/import/:id/confirm", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  const user = userOf(req), d = today();
  await run(res, async () => {
    const id = idOf(req.params.id);
    const result = await txAs(async (tx) => {
      const b = await batchOf(tx, id, true);
      if (b.status !== "draft") throw new ImportError("This import is already confirmed.", 409);
      const plan = await buildPlan(tx, { id: b.id, rows: b.rows as any, overrides: (b.overrides ?? {}) as any }, d);
      const created: number[] = [], cancelled: number[] = [], failed: { row: number; error: string }[] = [];
      for (const p of plan.rows.filter(x => x.status === "ready" || x.status === "cancelled")) {
        try {
          await tx.transaction(async (sp) => {
            const guest = await resolveGuest(sp, { guestName: p.guest });
            const group = p.reservations.length > 1 ? `IMP${b.id}-R${p.row}` : null;
            const notes = p.notes ?? `Imported from the sheet, row ${p.row}`; // exactly what the dry run showed
            for (const x of p.reservations) {
              // the platform reference (unique per channel) when the sheet has one, else none (owner, 2026-12-07: optional; an
              // OTA or agency booking without one is flagged); each room of a group gets "/<room>"; cancelled history gets
              // " (cancelled)" so it never blocks a live booking
              const base = p.ref ?? null;
              const ref = base ? `${base}${group ? `/${x.room}` : ""}${p.status === "cancelled" ? " (cancelled)" : ""}`.slice(0, 60) : null;
              const fields = { tableId: x.tableId, customerId: guest.id, channelId: p.channelId!, bookingRef: ref,
                platformRoomName: p.roomText.slice(0, 80) || null, collectModel: p.collectModel ?? "hotel_collects", commissionPct: null, arrival: x.arrival, departure: x.departure, adults: x.adults ?? p.adults ?? 1, children: 0, nationality: p.nationality ?? null,
                extraBed: false, breakfastIncluded: !!p.breakfast, currency: x.ratePerNightUsd != null ? "USD" : "NPR", rate: x.ratePerNightUsd, includesVat: null, notes };
              let resId: number;
              if (p.status === "cancelled") {
                const [row] = await sp.insert(hotelReservationsTable).values({ ...fields, rate: undefined, includesVat: undefined, status: "cancelled", cancelReason: "Cancelled in the sheet (red row)", createdBy: user } as any).returning();
                resId = row.id;
              } else resId = (await saveReservation(sp, fields as any, { user, role: "admin", today: d, status: "confirmed" })).id;
              await sp.update(hotelReservationsTable).set({ source: "import", importBatchId: b.id, importRow: p.row, groupRef: group }).where(eq(hotelReservationsTable.id, resId));
              await resEvent(sp, resId, "imported", { batchId: b.id, row: p.row, room: x.room, status: p.status === "cancelled" ? "cancelled" : "confirmed", group }, user);
              (p.status === "cancelled" ? cancelled : created).push(resId);
            }
          });
        } catch (e: any) { failed.push({ row: p.row, error: e?.message ?? String(e) }); }
      }
      const result = { created: created.length, cancelledHistory: cancelled.length, failed, review: plan.counts.review, duplicates: plan.counts.duplicates, past: plan.counts.past, skipped: plan.counts.skipped, reservationIds: [...created, ...cancelled] };
      await tx.update(hotelImportBatchesTable).set({ status: "confirmed", result, confirmedBy: user, confirmedAt: new Date() }).where(eq(hotelImportBatchesTable.id, b.id));
      return result;
    });
    await log(req, "hotel import confirmed", `hotel_import_batches#${id}`, { ...result, reservationIds: undefined });
    const [bt] = await db.select({ fileName: hotelImportBatchesTable.fileName }).from(hotelImportBatchesTable).where(eq(hotelImportBatchesTable.id, id));
    logActivity(req, { what: `Imported the booking sheet ${bt?.fileName ?? ""}: ${result.created} booking${result.created === 1 ? "" : "s"}, ${result.cancelledHistory} cancelled for the record${result.failed.length ? `, ${result.failed.length} row${result.failed.length === 1 ? "" : "s"} failed` : ""}`, refType: "hotel_import", refId: id });
    return result;
  });
});

export default router;
