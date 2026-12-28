import {
  type BrowserContext,
  expect as baseExpect,
  test as baseTest,
} from "@playwright/test";
import { STAGING_HOST, stagingBypassToken } from "./env";
import { adminContextOptions } from "./playwright-options";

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
  // Playwright's configured tracing already records every context created
  // from the browser fixture, including this one via `browser.newContext()`.
  // Calling `context.tracing.start()` here conflicts with that built-in trace
  // ("Tracing has been already started"); the admin pages are captured in the
  // test's regular trace artifact instead.
  adminContext: async ({ browser }, use) => {
    const context = await browser.newContext(adminContextOptions());
    try {
      await applyStagingBypass(context);
      await use(context);
    } finally {
      await context.close();
    }
  },
});

export const expect = baseExpect;
