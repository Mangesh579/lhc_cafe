// Build 3 Part D: the Data export allowlist. No set may carry a secret or an ID-number column; the XML is well-formed with
// the column names as element names and ISO dates; the range is capped. The API end to end runs in hotelCounter.test.ts.
import { describe, it, expect, afterEach } from "vitest";
import { DATASETS, toXml, xmlName, exportRange, MAX_DAYS } from "../lib/dataExport";
import { wellFormed } from "./xmlCheck";

const FORBIDDEN = /password|token|secret|hash|id_?no|api_?key|session/i;

describe("the allowlist", () => {
  it("has the eight sets the procedure lists", () => {
    expect(DATASETS.map(d => d.key)).toEqual(["hotel-invoices", "hotel-credit-notes", "hotel-payments", "hotel-print-log", "audit-log", "master-bill", "corrections", "sulimha-journal"]);
    expect(DATASETS.filter(d => d.pdfReport).map(d => d.key)).toEqual(["master-bill", "corrections"]);
  });
  it("no set has a column named like password, token, secret, hash or id_no", () => {
    for (const d of DATASETS) for (const c of d.columns) expect(c.name, `${d.key}.${c.name}`).not.toMatch(FORBIDDEN);
    for (const d of DATASETS) expect(new Set(d.columns.map(c => c.name)).size, d.key).toBe(d.columns.length);
  });
  it("and the check itself catches them", () => {
    for (const n of ["password_hash", "token_hint", "client_secret", "id_no", "idNo", "api_key", "session_id"]) expect(n).toMatch(FORBIDDEN);
  });
});

describe("XML", () => {
  afterEach(() => { delete process.env.DEMO_MODE; });
  const set = DATASETS.find(d => d.key === "master-bill")!;
  it("column names become valid element names", () => {
    expect(xmlName("Fiscal Year")).toBe("Fiscal_Year");
    expect(xmlName("Transaction Id")).toBe("Transaction_Id");
    expect(xmlName("9lives")).toBe("_9lives");
    expect(xmlName("Bill_no")).toBe("Bill_no");
  });
  it("is well-formed with awkward values; empty values are empty elements; dates stay ISO", () => {
    const xml = toXml(set, [{ "Fiscal Year": "2083/84", Bill_no: "SD-TI-2083/84-00001", Customer_name: `Tom & "Jerry" <Ltd> \u0007`, Bill_Date: "2026-12-16", Amount: 1000, "Is_bill_Active": true, "Customer_Pan": null }],
      { from: "2026-12-01", to: "2026-12-31" });
    expect(wellFormed(xml)).toBeNull();
    expect(xml).toContain("<Customer_name>Tom &amp; &quot;Jerry&quot; &lt;Ltd&gt; </Customer_name>");
    expect(xml).toContain("<Bill_Date>2026-12-16</Bill_Date>");
    expect(xml).toContain("<Customer_Pan/>");
    expect(xml).toContain("<Fiscal_Year>2083/84</Fiscal_Year>");
    expect(xml).not.toContain("<!--");
    expect(wellFormed("<a><b></a></b>")).not.toBeNull(); // the checker fails bad XML
  });
  it("in demo mode carries a comment line with the sample text", () => {
    process.env.DEMO_MODE = "true";
    const xml = toXml(set, [], { from: "2026-12-01", to: "2026-12-31" });
    expect(xml.split("\n")[1]).toMatch(/^<!-- SAMPLE – NOT A TAX DOCUMENT: demo data \(DEMO_MODE\) -->$/);
    expect(wellFormed(xml)).toBeNull();
  });
});

describe("the range", () => {
  it("needs both dates, in order, at most the cap", () => {
    expect(exportRange({ from: "2026-12-01", to: "2026-12-31" })).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(() => exportRange({ from: "2026-12-31", to: "2026-12-01" })).toThrow(/after the end/);
    expect(() => exportRange({ from: "x", to: "2026-12-01" })).toThrow(/Choose the dates/);
    expect(() => exportRange({ from: "2025-01-01", to: "2026-12-31" })).toThrow(new RegExp(`at most ${MAX_DAYS} days`));
  });
});
