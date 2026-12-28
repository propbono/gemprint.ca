import {
  type BrowserContext,
  expect as baseExpect,
  test as baseTest,
} from "@playwright/test";
import { STAGING_HOST, stagingBypassToken } from "./env";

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
export const test = baseTest.extend({
  context: async ({ context }, use) => {
    await applyStagingBypass(context);
    await use(context);
  },
});

export const expect = baseExpect;
