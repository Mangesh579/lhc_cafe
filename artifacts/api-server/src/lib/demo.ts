// DEMO_MODE (owner, 2026-12-15, docs/ird/demo-setup.md): a second deployment of the same release, with its own database
// sulimhadesk_demo, to show IRD officers and to test the CBMS sync later. It must never touch production data, so the API
// refuses to start when the mode and the database name disagree, prints carry a watermark, email is redirected to one
// inbox (lib/mail.ts), and the iCal sync is off.
export const DEMO_DB = "sulimhadesk_demo";
export const WATERMARK = "SAMPLE – NOT A TAX DOCUMENT";
export const BANNER = "SAMPLE – TEST DATA";
export const isDemo = () => process.env.DEMO_MODE === "true";

// null when the pair is allowed; otherwise the reason the API refuses to start
export function demoGuard(demo: boolean, dbName: string): string | null {
  if (demo && dbName !== DEMO_DB) return `DEMO_MODE=true but the database is "${dbName}", not ${DEMO_DB}: refusing to start.`;
  if (!demo && dbName === DEMO_DB) return `The database is ${DEMO_DB} but DEMO_MODE is not true: refusing to start.`;
  return null;
}

// pdfmake's watermark (drawn diagonally across every page)
export const pdfWatermark = () => (isDemo() ? { text: WATERMARK, color: "#b91c1c", opacity: 0.14, bold: true, fontSize: 46 } : undefined);
