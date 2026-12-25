import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Each test file starts its own in-memory PostgreSQL and hashes passwords. On a busy
    // machine, running every file at once makes PGlite time out; two workers keep the suite
    // deterministic without disabling any test.
    maxWorkers: 2,
    testTimeout: 60_000,
  },
});
