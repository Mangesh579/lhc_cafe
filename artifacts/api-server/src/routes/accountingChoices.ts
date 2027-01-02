// The accountant's choices (owner's brief 2026-12-22; docs/ird/accountant-answers.md; migration 074): Settings > Accountant's
// choices. The admin and the accountant see them with their history; only the admin changes them (fixed in code). A change
// applies from today and is a new row, so a locked day or a filed VAT month keeps the value it had.
import { Router } from "express";
import type { Response } from "express";
import { db } from "@workspace/db";
import { authenticate, type AuthRequest } from "../middlewares/auth";
import { audit } from "../lib/audit";
import { logActivity } from "../lib/activity";
import { nepalDay } from "../lib/ledgerData";
import { bsLabel } from "../lib/fiscal";
import { CHOICES, KEYS, NONCLAIMABLE_ONLY_COST, choiceHistory, choicesFrom, setChoices, validateChoices, type ChoiceKey } from "../lib/accountingChoices";

const router = Router();
const roleOf = (req: AuthRequest) => req.user?.role as string | undefined;
const userOf = (req: AuthRequest) => req.user?.username ?? "user";
// a key this version does not know (the API was rolled back) is shown as it is stored
const shown = (k: ChoiceKey, v: string) => !CHOICES[k] ? v : k === "nonclaimable_vat" ? "the cost of the purchase" : CHOICES[k].options ? (CHOICES[k].options!.find(o => o.value === v)?.label ?? v) : k === "cv_cost_limit" ? `Rs ${Number(v).toLocaleString("en-IN")}` : String(Number(v));

async function view(req: AuthRequest) {
  const today = nepalDay(new Date()), rows = await choiceHistory(db);
  return {
    today, todayBs: bsLabel(today), values: choicesFrom(rows, today), canChange: roleOf(req) === "admin",
    choices: KEYS.map(k => ({ key: k, field: CHOICES[k].field, label: CHOICES[k].label, answer: CHOICES[k].answer, min: CHOICES[k].min ?? null, max: CHOICES[k].max ?? null, values: CHOICES[k].values ?? null, options: CHOICES[k].options ?? null })),
    nonclaimableNote: NONCLAIMABLE_ONLY_COST,
    history: rows.slice().reverse().map(r => ({ id: r.id, label: CHOICES[r.key as ChoiceKey]?.label ?? r.key, value: shown(r.key as ChoiceKey, r.value),
      fromDay: r.fromDay, fromBs: r.fromDay <= "2000-01-01" ? "the start" : bsLabel(r.fromDay), setBy: r.setBy, note: r.note })),
  };
}

router.get("/accounting-choices", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (!["admin", "accountant"].includes(roleOf(req) ?? "")) { res.status(403).json({ error: "Only the admin and the accountant see the accountant's choices." }); return; }
  res.json(await view(req));
});

router.put("/accounting-choices", authenticate, async (req: AuthRequest, res: Response): Promise<void> => {
  if (roleOf(req) !== "admin") { res.status(403).json({ error: "Only the admin changes the accountant's choices." }); return; }
  const v = validateChoices(req.body);
  if ("error" in v) { res.status(400).json({ error: v.error }); return; }
  const note = String(req.body?.note ?? "").trim().replace(/\s+/g, " ").slice(0, 200) || null;
  const today = nepalDay(new Date());
  const done = await db.transaction((tx: any) => setChoices(tx, v.changes, userOf(req), today, note));
  if (done.length) {
    await audit({ username: userOf(req), action: "accountant's choices", ref: "accounting_choices", ip: req.ip ?? null, detail: JSON.stringify({ from: today, changes: done, note }) });
    logActivity(req, { page: "accounts", action: "change", what: `Changed the accountant's choices from ${bsLabel(today)}: ${done.map(([l, a, b]) => `${l} ${a} to ${b}`).join("; ")}${note ? ` (${note})` : ""}` });
  }
  res.json({ ...(await view(req)), changed: done.length });
});

export default router;
