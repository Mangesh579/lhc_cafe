import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    setupFiles: ["src/__tests__/setup.ts"],
    // audit 2026-11-29: posting tests on the in-memory database took just over 5 s when the suite ran in parallel (tds5b,
    // tds5c); 20 s keeps a real hang visible without failing on a busy machine
    testTimeout: 20000,
    // B5 Part A: on a real PostgreSQL (TEST_PG_URL) a file's database is created and dropped in its hooks, which takes longer
    // than the default 10 s when the suite runs in parallel. PGlite keeps the default.
    hookTimeout: process.env.TEST_PG_URL ? 180000 : 10000,
    env: {
      // lib/ledgerData.ts imports @workspace/db, which needs a DATABASE_URL to load. This address is never
      // connected to: pure tests do not touch a database, and route tests swap in an in-memory PGlite database.
      DATABASE_URL: "postgres://unit-test@127.0.0.1:1/never-connected",
      // Dummy values so the Express app can load in route tests. Test-only, not real secrets.
      SESSION_SECRET: "test-only-session-secret-not-used-in-production-0123456789",
      RESEND_API_KEY: "re_test_dummy_key",
      LOG_LEVEL: "silent",
    },
  },
});
