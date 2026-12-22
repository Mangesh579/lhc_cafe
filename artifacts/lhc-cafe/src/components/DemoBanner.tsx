// DEMO_MODE (owner, 2026-12-15): the demo deployment shows this fixed band on every page, the login page included. The API
// says whether it runs in demo mode (/api/healthz "demo"); VITE_DEMO_MODE=true on the demo's Vercel project shows it even
// before the API answers.
import { useEffect, useState } from "react";
import { BANNER } from "../../../api-server/src/lib/demo";
import { setDemoMode } from "@/lib/demoMode";

export function DemoBanner() {
  const [demo, setDemo] = useState(import.meta.env.VITE_DEMO_MODE === "true");
  useEffect(() => {
    fetch(`${import.meta.env.VITE_API_BASE ?? ""}/api/healthz`).then(r => r.json()).then(d => { if (d?.demo === true) { setDemo(true); setDemoMode(true); } }).catch(() => {});
  }, []);
  useEffect(() => { document.body.style.paddingTop = demo ? "28px" : ""; }, [demo]);
  if (!demo) return null;
  return (
    <div role="status" className="fixed inset-x-0 top-0 z-[200] flex h-7 items-center justify-center bg-solid-red-700 text-xs font-bold tracking-wider text-white print:hidden">
      {BANNER}
    </div>
  );
}
