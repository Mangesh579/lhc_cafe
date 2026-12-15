// The software's name and the About line (IRD, owner 2026-12-15); the commit, its day and the newest migration come from the
// build (vite.config.ts)
import { SOFTWARE_NAME, aboutLine } from "../../../api-server/src/lib/brand";
import { bsDay } from "./bsDate";

declare const __RELEASE__: { commit: string; day: string; migration: string };

export { SOFTWARE_NAME };
export const ABOUT_LINE = aboutLine({ releaseBs: bsDay(__RELEASE__.day), commit: __RELEASE__.commit, migration: __RELEASE__.migration });
