// DEMO_MODE (owner, 2026-12-15): set by DemoBanner from the API; every bill printed in the browser carries the watermark
import { WATERMARK } from "../../../api-server/src/lib/demo";

let on = import.meta.env.VITE_DEMO_MODE === "true";
export const setDemoMode = (v: boolean) => { on = on || v; };
export const isDemoMode = () => on;
// a diagonal mark over the printed bill (fixed, so it repeats on every printed page)
export const printMark = () => on
  ? `<div style="position:fixed;top:35%;left:-10%;right:-10%;text-align:center;transform:rotate(-35deg);font:bold 26px sans-serif;color:rgba(185,28,28,.28);pointer-events:none;z-index:9">${WATERMARK}</div>`
  : "";
