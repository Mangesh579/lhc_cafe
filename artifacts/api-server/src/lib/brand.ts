// The software's own name, in one place (IRD submission, owner 2026-12-15). Shared with the web app like bsCore.ts.
// It names the software only: the café's brand ("Legendary House Cafe", "LHC Cafe") and the businesses' names stay as they are.
export const SOFTWARE_NAME = "SulimhaDesk";
export const SOFTWARE_VERSION = "1.0";

// The line the IRD letter quotes: "SulimhaDesk 1.0 · release 29 Mangsir 2083 · commit abc1234 · database migration 053"
export function aboutLine(r: { releaseBs: string; commit: string; migration: string }): string {
  return `${SOFTWARE_NAME} ${SOFTWARE_VERSION} · release ${r.releaseBs} · commit ${r.commit} · database migration ${r.migration}`;
}
