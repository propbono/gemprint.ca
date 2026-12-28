import type { Page } from "@playwright/test";
import { resolveBaseUrl, stagingBypassToken } from "./env";
import { expect } from "./fixtures";

/**
 * Operator/admin-flow helpers. The operator signs in through the Payload admin
 * UI; read-only assertions (job status, email-log rows) go through the same
 * guarded `/api/orders/:id/…` endpoints the admin panel itself calls, so the
 * tests never fabricate a status.
 */

export type EmailLogRow = {
  type: string | null;
  status: string | null;
  recipient: string | null;
  attempts: number | null;
};

/** Sign the operator into the Payload admin panel. */
export async function adminLogin(
  page: Page,
  email: string,
  password: string
): Promise<void> {
  await page.goto("/admin/login");
  await page.locator('input[name="email"]').first().fill(email);
  await page.locator('input[name="password"]').first().fill(password);
  await page.getByRole("button", { name: /^(log ?in|login)$/i }).click();
  await expect(page).toHaveURL(/\/admin(?!\/login)/, { timeout: 30_000 });
  await expect(page.getByText(/dashboard|collections/i).first()).toBeVisible({
    timeout: 30_000,
  });
}

/**
 * Headers for an admin API read: the Vercel bypass token (when configured)
 * plus the same-origin fetch metadata a browser would send.
 *
 * `payload.config.ts` sets `csrf: [serverURL]`, and Payload's cookie
 * extraction (`extractJWT`) ignores the admin `payload-token` cookie unless
 * the request carries either an `Origin` in that allowlist or an acceptable
 * `Sec-Fetch-Site`. Playwright's APIRequestContext sends neither, so the read
 * came back 403 ("You are not allowed to perform this action."). Staging's
 * `PAYLOAD_SERVER_URL` is the site origin, so `resolveBaseUrl()`'s origin is
 * the allowlisted one.
 */
export function adminApiHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    accept: "application/json",
    origin: new URL(resolveBaseUrl()).origin,
    "sec-fetch-site": "same-origin",
  };
  const bypass = stagingBypassToken();
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  return headers;
}

/**
 * Fetch a same-origin endpoint with the page context's admin cookies. Uses the
 * browser context's API request context instead of in-page `fetch` so the read
 * cannot race a client-side reload (which destroys the page execution context).
 */
async function apiGet<T>(page: Page, path: string): Promise<T> {
  const response = await page.request.get(path, {
    headers: adminApiHeaders(),
  });
  if (!response.ok()) {
    throw new Error(`API ${response.status()} for ${path}`);
  }
  return (await response.json()) as T;
}

/** Resolve a `GEM-####` order number to its numeric id (operator read). */
export async function lookupOrderId(
  page: Page,
  orderNumber: string
): Promise<number> {
  const body = await apiGet<{ docs?: { id?: number }[] }>(
    page,
    `/api/orders?where[orderNumber][equals]=${encodeURIComponent(orderNumber)}&limit=1&depth=0`
  );
  const id = body?.docs?.[0]?.id;
  if (!id) {
    throw new Error(`Order ${orderNumber} was not found via the admin API`);
  }
  return id;
}

/** Open the order edit view and wait for its number to render. */
export async function openOrderEdit(
  page: Page,
  orderId: number,
  orderNumber: string
): Promise<void> {
  await page.goto(`/admin/collections/orders/${orderId}`);
  await expect(
    page.getByText(orderNumber, { exact: true }).first()
  ).toBeVisible({
    timeout: 30_000,
  });
}

/** The current `jobStatus` of an order, read through the admin API. */
export async function orderJobStatus(
  page: Page,
  orderId: number
): Promise<string | null> {
  const body = await apiGet<{ jobStatus?: string | null }>(
    page,
    `/api/orders/${orderId}?depth=0`
  );
  return body?.jobStatus ?? null;
}

/** Poll until the order's `jobStatus` reaches the expected value. */
export async function waitForJobStatus(
  page: Page,
  orderId: number,
  expected: string
): Promise<void> {
  await expect
    .poll(() => orderJobStatus(page, orderId), { timeout: 60_000 })
    .toBe(expected);
}

/** The order's email-log rows, read through the admin API. */
export async function orderEmails(
  page: Page,
  orderId: number
): Promise<EmailLogRow[]> {
  const body = await apiGet<{ emails?: EmailLogRow[] }>(
    page,
    `/api/orders/${orderId}/emails`
  );
  return body?.emails ?? [];
}

/** Poll until one email-log row reaches the expected status. */
export async function waitForEmailStatus(
  page: Page,
  orderId: number,
  type: string,
  expectedStatus: string
): Promise<void> {
  await expect
    .poll(
      async () => {
        const emails = await orderEmails(page, orderId);
        return emails.find((row) => row.type === type)?.status ?? null;
      },
      { timeout: 90_000 }
    )
    .toBe(expectedStatus);
}

/** Click a job-status action button in the order's sidebar panel. */
export async function clickJobStatus(page: Page, label: string): Promise<void> {
  await page.getByRole("button", { name: label, exact: true }).click();
}

/** Click "Confirm payment received" for a pending Interac order. */
export async function confirmInteracPayment(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Confirm payment received" }).click();
}

/**
 * Click a job-status action, then wait for the database to reflect the new
 * status and for the admin page's post-action reload to settle.
 */
export async function changeJobStatus(
  page: Page,
  orderId: number,
  label: string,
  expectedJobStatus: string
): Promise<void> {
  await clickJobStatus(page, label);
  await waitForJobStatus(page, orderId, expectedJobStatus);
  await page.waitForLoadState("load");
}

/** The operator "Emails" panel row (innermost container) for an email type. */
export function emailPanelRow(page: Page, typeLabel: string) {
  return page
    .locator("div")
    .filter({ has: page.getByText(typeLabel, { exact: true }) })
    .filter({ has: page.getByRole("button", { name: /resend|send email/i }) })
    .last();
}

/** The resend button inside the panel row for a given email type label. */
export function resendButton(page: Page, typeLabel: string) {
  return emailPanelRow(page, typeLabel).getByRole("button", {
    name: /resend|send email/i,
  });
}
