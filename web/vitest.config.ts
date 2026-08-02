import { defineConfig } from "vitest/config";

// Pinned before the test workers spawn so date formatting is deterministic.
// Deliberately west of UTC: that's where treating a date-only value as UTC
// midnight renders the previous day, which is the bug these tests guard.
process.env.TZ = "America/Chicago";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
  },
});
