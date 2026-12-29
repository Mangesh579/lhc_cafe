// Accountant questions (owner's brief 2026-12-29; migration 081): the lists, the checks (no database) and the two documents:
// the one-page sheet of the questions ticked "on the next sheet" (PDF and Excel) and the Excel of everything.
import type { accountantQuestionsTable } from "@workspace/db";
import type { ReportDoc, XRow } from "./reports/exportDocs";
import { bsLabel } from "./fiscal";
import { realDay } from "./hotel";
import { nepalDay } from "./ledgerData";
import { bsWithAd } from "./reportFormat";

export type Question = typeof accountantQuestionsTable.$inferSelect;
export const AREAS = { vat_return: "VAT return", cafe_move: "Café move", purchases_posting: "Purchases posting", journal: "Journal", pack: "Pack", other: "Other", owner: "Owner" };
export const GROUPS = { before_2_jan: "Before 2 Jan 2027", before_15_jan: "Before 15 Jan 2027", before_13_feb: "Before 13 Feb 2027", later: "Later" };
export const STATUSES = { open: "Open", asked: "Asked", answered: "Answered", not_needed: "Not needed", owner_decision: "Owner decision" };
export const OPTIONS = { yes_no: "Yes or no", number: "A number", date: "A date", account: "An account code", text: "In words" };
export const NEPALI_NOTE = "The Nepali wording was not written by a native reader. Have a native reader check it.";

const pairs = (o: Record<string, string>) => Object.entries(o).map(([key, label]) => ({ key, label }));
export const LISTS = { areas: pairs(AREAS), groups: pairs(GROUPS), statuses: pairs(STATUSES), options: pairs(OPTIONS) };

const has = (o: object, k: unknown): k is string => typeof k === "string" && Object.hasOwn(o, k);
// a real day inside the Nepali calendar the app holds: a mistyped year would stop the sheet from being made
const goodDay = (d: unknown): d is string => { try { return realDay(d) && !!bsLabel(d); } catch { return false; } };
const tidy = (v: unknown) => String(v ?? "").replace(/\r/g, "").trim();
const TEXTS = { questionEn: ["The question in English", 1000], questionNe: ["The question in Nepali", 1000], whyEn: ["Why it matters (English)", 1000], whyNe: ["Why it matters (Nepali)", 1000],
  ifNoAnswer: ["If no answer, the build does", 500], sourceDoc: ["The source document", 200], sourceSection: ["The source section", 100] } as const;
export const MAX_ANSWER = 2000;

// Only the fields sent are checked and returned. partial: an edit; else a new question (its required fields must be there).
// Answered is set only by saving an answer. The code never changes: the seed (081) knows a question by it.
export function validateQuestion(b: any, partial: boolean): { values: Partial<Question> } | { error: string } {
  const v: Partial<Question> = {}, sent = (k: string) => b?.[k] !== undefined;
  if (!partial) for (const k of ["questionEn", "area", "grp", "answerOptions"]) if (!sent(k)) b = { ...b, [k]: null };
  if (partial && sent("code")) return { error: "The code of a question stays as it is." };
  if (!partial) {
    v.code = tidy(b?.code).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{0,19}$/.test(v.code)) return { error: "Give the question a code of up to 20 letters, numbers and dashes, for example VAT-Q20." };
  }
  for (const [k, [label, max]] of Object.entries(TEXTS)) if (sent(k)) {
    const t = tidy(b[k]);
    if (t.length > max) return { error: `${label}: keep it under ${max} letters.` };
    (v as any)[k] = t;
  }
  if (sent("questionEn") && !v.questionEn) return { error: "Write the question in English." };
  if (sent("area")) { if (!has(AREAS, b.area)) return { error: "Choose the area." }; v.area = b.area; }
  if (sent("grp")) { if (!has(GROUPS, b.grp)) return { error: "Choose the group." }; v.grp = b.grp; }
  if (sent("answerOptions")) {
    const o = Array.isArray(b.answerOptions) ? b.answerOptions : [];
    if (!o.length || !o.every((x: unknown) => has(OPTIONS, x))) return { error: "Tick at least one kind of answer." };
    v.answerOptions = Object.keys(OPTIONS).filter(k => o.includes(k));
  }
  if (sent("status")) {
    if (!has(STATUSES, b.status)) return { error: "Choose the status." };
    if (b.status === "answered") return { error: "Use Answer to record the answer." };
    v.status = b.status;
  }
  for (const k of ["neededBy", "askedOn"] as const) if (sent(k)) {
    const d = b[k] || null;
    if (d !== null && !goodDay(d)) return { error: `${k === "neededBy" ? "Needed by" : "Asked on"}: choose a date.` };
    v[k] = d;
  }
  if (sent("nextSheet")) { if (typeof b.nextSheet !== "boolean") return { error: "On the next sheet is yes or no." }; v.nextSheet = b.nextSheet; }
  return { values: v };
}

export function validateAnswer(b: any, today = nepalDay(new Date())): { answer: string; answeredOn: string } | { error: string } {
  const answer = tidy(b?.answer), answeredOn = b?.answeredOn || today;
  if (!answer) return { error: "Write the answer first." };
  if (answer.length > MAX_ANSWER) return { error: `Keep the answer under ${MAX_ANSWER} letters.` };
  if (!goodDay(answeredOn)) return { error: "Answered on: choose a date." };
  if (answeredOn > today) return { error: "The answer cannot be dated after today." };
  return { answer, answeredOn };
}

// ── the documents ──
const BLANK: Record<string, string> = { number: "Number", date: "Date", account: "Account code", text: "Answer" };
const inOrder = (rows: Question[]) => [...rows].sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id);
export const onSheet = (rows: Question[]) => inOrder(rows).filter(q => q.nextSheet && !q.retiredAt);
const today = () => nepalDay(new Date());
const BUSINESS = ["Sulimha Durbar and Legendary House Cafe & Barista Coffee School", "Sulimha Durbar, Patan"];

// what the accountant fills in: tick boxes for yes or no, a blank line for anything else
function answerCell(options: string[]) {
  const boxes = options.includes("yes_no") ? ["Yes", "No"] : [];
  const lines = options.filter(o => o !== "yes_no").map(o => BLANK[o]);
  return { text: [boxes.map(b => `☐ ${b}`).join("   "), ...lines.map(l => `${l}: ____________`)].filter(Boolean).join("\n"), pdf: "", boxes, lines };
}

export function sheetDoc(rows: Question[]): ReportDoc {
  const list = onSheet(rows), day = today();
  return {
    title: "Questions for the accountant", fileReport: "Accountant-Questions", filePeriod: day, business: BUSINESS,
    periodText: `Sheet of ${bsWithAd(day)}`, postedText: "Please tick or write the answer to each question.", warning: null, extraLines: [`Note: ${NEPALI_NOTE}`],
    orientation: "landscape", zero: "dash", pdfRows: list.length, fitPage: true,
    sections: [{
      title: `${list.length} question${list.length === 1 ? "" : "s"}`,
      columns: [{ key: "no", label: "No.", type: "text", width: 5 }, { key: "code", label: "Code", type: "text", width: 11 },
        { key: "en", label: "Question", type: "text", width: 48 }, { key: "ne", label: "Question in Nepali", type: "text", width: 48, nepali: true },
        { key: "answer", label: "Answer", type: "text", width: 24, pdfWidth: 125 }, { key: "neededBy", label: "Needed by", type: "date" }],
      rows: list.map((q, i): XRow => ({ cells: { no: String(i + 1), code: q.code, en: q.questionEn, ne: q.questionNe, answer: answerCell(q.answerOptions), neededBy: q.neededBy } })),
    }],
  };
}

// every question with its answer, retired ones too, in the admin's order (Excel only)
export function allDoc(rows: Question[]): ReportDoc {
  const list = inOrder(rows), day = today();
  const t = (key: string, label: string, width = 14) => ({ key, label, type: "text" as const, width });
  return {
    title: "Accountant questions and answers", fileReport: "Accountant-Questions-All", filePeriod: day, business: BUSINESS,
    periodText: `As on ${bsWithAd(day)}`, postedText: "Every question, answered, open and retired.", warning: null, extraLines: [`Note: ${NEPALI_NOTE}`],
    orientation: "landscape", zero: "dash", pdfRows: list.length,
    sections: [{
      title: "Questions",
      columns: [t("no", "No.", 5), t("code", "Code", 11), t("area", "Area"), t("grp", "Group", 18), t("status", "Status"), t("en", "Question", 48), t("ne", "Question in Nepali", 48),
        t("options", "Kind of answer", 18), t("answer", "Answer", 40), { key: "answeredOn", label: "Answered on", type: "date" }, t("answerBy", "Answer entered by"), { key: "askedOn", label: "Asked on", type: "date" },
        { key: "neededBy", label: "Needed by", type: "date" }, t("ifNoAnswer", "If no answer, the build does", 32), t("whyEn", "Why it matters", 40), t("whyNe", "Why it matters in Nepali", 40),
        t("source", "Source", 40), t("sheet", "On the next sheet", 10), t("retired", "Retired", 10)],
      rows: list.map((q, i): XRow => ({ cells: { no: String(i + 1), code: q.code, area: (AREAS as any)[q.area], grp: (GROUPS as any)[q.grp], status: (STATUSES as any)[q.status], en: q.questionEn, ne: q.questionNe,
        options: q.answerOptions.map(o => (OPTIONS as any)[o]).join(", "), answer: q.answer, answeredOn: q.answeredOn, answerBy: q.answerBy, askedOn: q.askedOn, neededBy: q.neededBy, ifNoAnswer: q.ifNoAnswer,
        whyEn: q.whyEn, whyNe: q.whyNe, source: [q.sourceDoc, q.sourceSection && `section ${q.sourceSection}`].filter(Boolean).join(", "), sheet: q.nextSheet && !q.retiredAt ? "Yes" : "", retired: q.retiredAt ? "Yes" : "" } })),
    }],
  };
}
