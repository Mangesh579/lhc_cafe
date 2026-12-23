// speed (fix-speed-2, owner 2026-12-23): Excel and PDF libraries load when an export is pressed, not with the page
export const loadXlsx = () => import("xlsx");
export async function loadPdf() {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([import("jspdf"), import("jspdf-autotable")]);
  return { jsPDF, autoTable };
}
