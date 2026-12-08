import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "toolkit-responsive.spec.ts",
  workers: 1,
  timeout: 90_000,
  reporter: "list",
  use: { ...devices["Desktop Chrome"], trace: "off" },
  webServer: {
    command: "node scripts/local-role-preview.mjs --approval-ui-only",
    url: "http://127.0.0.1:3113/infrastructure",
    reuseExistingServer: false,
    timeout: 180_000,
    gracefulShutdown: { signal: "SIGTERM", timeout: 45_000 },
  },
});
