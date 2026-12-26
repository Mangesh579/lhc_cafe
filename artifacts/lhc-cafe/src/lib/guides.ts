// The task guides, bundled at build time from docs/guides/*.md into the Help page's own chunk (only pages/help.tsx imports
// this file). The format and the search are in lib/guideSearch.ts.
import { parseGuide, AREA_ORDER, type Guide } from "@/lib/guideSearch";

const files = import.meta.glob("../../../../docs/guides/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
export const GUIDES: Guide[] = Object.values(files).map(parseGuide).sort((a, b) => AREA_ORDER.indexOf(a.area) - AREA_ORDER.indexOf(b.area) || a.title.localeCompare(b.title));
export const guideHref = (id: string) => `/help?guide=${encodeURIComponent(id)}`;
