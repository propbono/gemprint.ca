import { defineConfig, devices } from "@playwright/test";
import { assertStagingOnly, resolveBaseUrl } from "./support/env";

const BASE_URL = resolveBaseUrl();

// Hard safety gate: these tests must only ever run against staging. This runs
// at config load time, before any browser or test is launched.
assertStagingOnly(BASE_URL);

/**
 * Staging-only E2E suite. Runs serially against the live staging deployment
 * (no `webServer`): every test hits `E2E_BASE_URL` (default
 * `https://staging.gemprint.ca`). The Vercel Deployment Protection bypass
 * header is applied per-request by the fixture in `support/fixtures.ts`.
 */
export default defineConfig({
  testDir: "./specs",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "./playwright-report" }],
  ],
  outputDir: "./test-results",
  use: {
    baseURL: BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
