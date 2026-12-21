// Build 17: IRD's upload templates in docs/ird/source. The files were once named the wrong way round, so each is checked by its
// sheet content (the purchase book is "Nepali PB", खरिद खाता, Rule 23(1)(छ); the sales book "Nepali SB", बिक्री खाता, Rule 23(1)(ज)),
// and our sales upload file's headings are checked cell for cell against the saved sales template.
import { describe, it, expect } from "vitest";
import ExcelJS from "exceljs";
import { fileURLToPath } from "node:url";
import { SB_SHEET, SB_COLS, SB_HEAD, SB_MERGES, TAXPAYER_LABELS } from "../lib/reports/irdTemplates";

const SRC = fileURLToPath(new URL("../../../../docs/ird/source/", import.meta.url));
const open = async (name: string) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(SRC + name); return wb; };
const rowText = (ws: ExcelJS.Worksheet, r: number, cols: number) => Array.from({ length: cols }, (_, c) => ws.getCell(r, c + 1).value ?? null);

describe("IRD's upload templates (docs/ird/source)", () => {
  it.each([
    ["ird-purchase-book-template-DRAFT.xlsx", "Nepali PB", "खरिद खाता", "(छ)", 16, "आपूर्तिकर्ताको नाम"],
    ["ird-sales-book-template-DRAFT.xlsx", "Nepali SB", "बिक्री खाता", "(ज)", 15, "खरिदकर्ताको नाम"],
  ])("%s holds the book its name says (sheet, title, rule, column count, party heading)", async (file, sheet, title, clause, cols, party) => {
    const wb = await open(file);
    expect(wb.worksheets.map(w => w.name)).toEqual([sheet]);
    expect([wb.creator ?? "", wb.lastModifiedBy ?? ""]).toEqual(["", ""]); // the repository is public: no person's name in the file
    const ws = wb.worksheets[0];
    expect(ws.getCell("A1").value).toBe(title);
    expect(String(ws.getCell("A2").value)).toContain(`खण्ड  ${clause}`);
    expect(ws.columnCount).toBe(cols);
    expect(ws.actualRowCount).toBe(6); // header only (the template has formatted empty rows below)
    expect(rowText(ws, 6, cols)).toContain(party);
    for (let r = 1; r <= 6; r++) for (let c = 1; c <= cols; c++) expect(ws.getCell(r, c).numFmt ?? "General").toBe("General");
  });

  it("our sales upload headings are the saved sales template's, cell for cell", async () => {
    const ws = (await open("ird-sales-book-template-DRAFT.xlsx")).getWorksheet(SB_SHEET)!;
    expect(ws.columnCount).toBe(SB_COLS);
    for (const [r, texts] of Object.entries(SB_HEAD)) expect(rowText(ws, Number(r), SB_COLS)).toEqual(texts);
    expect(rowText(ws, 3, SB_COLS).every(v => v === null)).toBe(true); // row 3 is blank: our DRAFT note goes there
    const a4 = String(ws.getCell("A4").value);
    let at = 0; for (const l of TAXPAYER_LABELS) { const i = a4.indexOf(l, at); expect(i).toBeGreaterThanOrEqual(at); at = i + l.length; }
    expect([...(ws.model as any).merges].sort()).toEqual([...SB_MERGES].sort());
  });
});
