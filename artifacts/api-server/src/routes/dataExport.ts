// Build 3 Part D: the Data export page's API (lib/dataExport.ts), the admin and the accountant only; Build 5 Part D: and an IRD
// officer's read-only login (every set is Sulimha's or the hotel's; its exports go to Sulimha's audit trail)
import { Router } from "express";
import type { Response } from "express";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { audit } from "../lib/audit";
import { IRD_ROLE } from "../lib/ird";
import { DATASETS, datasetOf, exportRange, loadSet, toXml, toXlsx, DataExportError, MAX_ROWS, MAX_DAYS } from "../lib/dataExport";

const router = Router();
const allowed = (req: AuthRequest, res: Response) => {
  if (["admin", "accountant", IRD_ROLE].includes((req.user?.role as string | undefined) ?? "")) return true;
  res.status(403).json({ error: "Only the admin and the accountant export data." }); return false;
};

router.get("/data-export/sets", authenticate, (req: AuthRequest, res: Response): void => {
  if (!allowed(req, res)) return;
  res.json({ maxRows: MAX_ROWS, maxDays: MAX_DAYS, sets: DATASETS.map(d => ({ key: d.key, label: d.label, columns: d.columns.map(c => c.name), pdfReport: d.pdfReport ?? null })) });
});

router.get("/data-export/:set", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!allowed(req, res)) return;
  try {
    const set = datasetOf(String(req.params.set));
    if (!set) throw new DataExportError(404, "No such data set.");
    const format = String(req.query.format ?? "");
    if (format !== "xlsx" && format !== "xml") throw new DataExportError(400, "format must be xlsx or xml.");
    const range = exportRange(req.query as Record<string, unknown>);
    const data = await loadSet(set, range.from, range.to);
    await audit({ username: req.user!.username, action: req.user!.role === IRD_ROLE ? "sulimha ird data exported" : "data_exported", ref: set.key, detail: `${set.label}, ${range.from} to ${range.to}, ${data.length} rows, ${format}`, ip: req.ip ?? null });
    const name = `${set.key}_${range.from}_to_${range.to}.${format}`;
    res.set("Content-Disposition", `attachment; filename="${name}"`);
    res.set("Cache-Control", "no-store");
    if (format === "xml") { res.type("application/xml; charset=utf-8").send(toXml(set, data, range)); return; }
    res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet").send(await toXlsx(set, data, range));
  } catch (e) {
    if (e instanceof DataExportError) { res.status(e.status).json({ error: e.message }); return; }
    throw e;
  }
});

export default router;
