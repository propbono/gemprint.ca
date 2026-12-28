import {
  type BrowserContext,
  expect as baseExpect,
  test as baseTest,
} from "@playwright/test";
import { STAGING_HOST, stagingBypassToken } from "./env";
import { adminContextOptions, stagingUse } from "./playwright-options";

/**
 * Applies the Vercel Deployment Protection automation bypass to every request
 * headed for `staging.gemprint.ca` (and only those requests — the token is
 * never sent to Stripe, PayPal or the S3/R2 upload host).
 */
export async function applyStagingBypass(
  context: BrowserContext
): Promise<void> {
  const bypass = stagingBypassToken();
  if (!bypass) return;

  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const headers = { ...route.request().headers() };
    if (url.hostname.toLowerCase() === STAGING_HOST) {
      headers["x-vercel-protection-bypass"] = bypass;
    }
    await route.continue({ headers });
  });
}

/**
 * The shared `test`/`expect` pair. The default browser context automatically
 * carries the staging bypass header; separate contexts (e.g. an admin session)
 * opt in through {@link applyStagingBypass}.
 */
export const test = baseTest.extend<{ adminContext: BrowserContext }>({
  context: async ({ context }, use) => {
    await applyStagingBypass(context);
    await use(context);
  },
  adminContext: async ({ browser }, use, testInfo) => {
    const context = await browser.newContext(adminContextOptions());
    await applyStagingBypass(context);
    const traceMode = testInfo.project.use.trace ?? stagingUse.trace;
    if (traceMode !== "off") {
      await context.tracing.start({
        screenshots: true,
        snapshots: true,
        sources: true,
      });
    }
    await use(context);
    try {
      const failed = testInfo.status !== testInfo.expectedStatus;
      if (traceMode !== "off") {
        const shouldSaveTrace =
          traceMode === "on" ||
          failed ||
          (traceMode === "on-first-retry" && testInfo.retry > 0) ||
          (traceMode === "on-all-retries" && testInfo.retry > 0);
        if (shouldSaveTrace) {
          const path = testInfo.outputPath("admin-trace.zip");
          await context.tracing.stop({ path });
          await testInfo.attach("admin-trace", {
            path,
            contentType: "application/zip",
          });
        } else {
          await context.tracing.stop();
        }
      }
    } finally {
      await context.close();
    }
  },
});

export const expect = baseExpect;
