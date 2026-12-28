import { defineConfig } from "@playwright/test";
import { assertStagingOnly, resolveBaseUrl } from "./support/env";
import { stagingDevice, stagingUse } from "./support/playwright-options";

const BASE_URL = resolveBaseUrl();

// Hard safety gate: these tests must only ever run against staging. This runs
// at config load time, before any browser or test is launched.
assertStagingOnly(BASE_URL);

/**
 * Staging-only E2E suite. Runs serially against the live staging deployment
 * (no `webServer`): every test hits `E2E_BASE_URL` (default
 * `https://staging.gemprint.ca`). The Vercel Deployment Protection bypass
 * header is applied per browser request by the fixture in
 * `support/fixtures.ts`; APIRequestContext calls (`page.request`, which
 * `context.route` does not intercept) attach it explicitly in
 * `support/admin.ts`.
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
    ...stagingUse,
    // Fail fast on a missing/broken selector instead of eating the whole
    // per-test timeout: actions and navigations get bounded budgets, and
    // individual assertions carry their own explicit timeouts where a real
    // async step (price quote, artwork upload, payment redirect) legitimately
    // needs longer.
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    {
      name: "chromium",
      use: { ...stagingDevice },
    },
  ],
});
