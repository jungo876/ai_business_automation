import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests for critical user journeys.
 * Prerequisites: local Supabase + Redis running, app on E2E_BASE_URL (default
 * http://localhost:3000) and the worker running (`npm run worker`) for document
 * processing. See TESTING.md.
 */
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  // One retry: the owner journey calls a real (local) LLM whose cold start can exceed timeouts.
  retries: 1,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] }, testMatch: /mobile\.spec\.ts/ },
  ],
});
