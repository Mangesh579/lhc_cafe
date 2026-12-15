import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import fs from "fs";
import { execSync } from "child_process";

// Each build's id (the Vercel commit, or the build time). It is put in the page and in /version.json, so an open page can
// see that a newer version was deployed (components/UpdateNotice.tsx).
const buildId = (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 12) || String(Date.now());

// The About line (IRD, owner 2026-12-15): the build's commit and date from git (Vercel's commit variable if git is missing),
// and the newest migration file in db/migrations
const git = (cmd: string) => { try { return execSync(`git ${cmd}`, { cwd: import.meta.dirname, stdio: ["ignore", "pipe", "ignore"] }).toString().trim(); } catch { return ""; } };
const release = {
  commit: git("rev-parse --short=7 HEAD") || (process.env.VERCEL_GIT_COMMIT_SHA ?? "").slice(0, 7) || "unknown",
  day: git("log -1 --format=%cs") || new Date().toISOString().slice(0, 10),
  migration: (() => { try { return fs.readdirSync(path.resolve(import.meta.dirname, "../../db/migrations")).filter(f => /^\d{3}_.*\.sql$/.test(f)).sort().pop()?.slice(0, 3) ?? "unknown"; } catch { return "unknown"; } })(),
};

export default defineConfig({
  define: { __BUILD_ID__: JSON.stringify(buildId), __RELEASE__: JSON.stringify(release) },
  plugins: [react(), tailwindcss(), {
    name: "version-json",
    apply: "build",
    generateBundle() { this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ buildId }) }); },
  }],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
    dedupe: ["react", "react-dom"],
  },
  root: path.resolve(import.meta.dirname),
  build: {
    outDir: path.resolve(import.meta.dirname, "dist/public"),
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    host: "0.0.0.0",
    proxy: {
      "/api": "http://localhost:3000",
    },
  },
});
