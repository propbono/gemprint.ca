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

type StatusActionOutcome = {
  ok: boolean;
  status: number;
  message: string;
};

/** Parse the endpoint's `{ ok, message }` body without trusting its shape. */
async function readStatusBody(response: {
  text: () => Promise<string>;
}): Promise<string> {
  const text = await response.text().catch(() => "");
  try {
    const body = JSON.parse(text) as { message?: unknown };
    if (typeof body?.message === "string") return body.message;
  } catch {
    // Non-JSON body (e.g. a Vercel 504 HTML/text timeout page).
  }
  return text.slice(0, 200);
}

/**
 * Wait for the order panel to be ready for the next status action: the page
 * finished its post-action reload, the button is rendered and enabled, and
 * the panel's own status line shows the status we expect to be leaving.
 */
async function waitForStatusPanel(
  page: Page,
  jobStatus: string | null
): Promise<void> {
  await page.waitForLoadState("load");
  if (jobStatus) {
    await expect(
      page.getByText(`Job status · ${jobStatus.replace(/_/g, " ")}`).first()
    ).toBeVisible({ timeout: 30_000 });
  }
}

/**
 * Click a panel action and wait for its `POST /api/orders/:id/status`.
 *
 * The panel reloads the whole admin page (`window.location.reload()`) as soon
 * as an action succeeds, and its buttons stay disabled while a request is in
 * flight. A click that lands during that reload / React re-hydration is
 * silently swallowed — no request is ever sent — which is why the request is
 * captured with `waitForResponse` alongside the click, and a click that
 * produced no request is retried once the page has settled.
 */
async function clickStatusAction(
  page: Page,
  label: string,
  expectedCurrentJobStatus: string | null
): Promise<StatusActionOutcome> {
  const button = page.getByRole("button", { name: label, exact: true });
  let lastError = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    await waitForStatusPanel(page, expectedCurrentJobStatus);
    await expect(button).toBeVisible({ timeout: 30_000 });
    await expect(button).toBeEnabled({ timeout: 30_000 });
    try {
      const [response] = await Promise.all([
        page.waitForResponse(
          (r) =>
            r.request().method() === "POST" &&
            new URL(r.url()).pathname.endsWith("/status"),
          { timeout: 20_000 }
        ),
        button.click({ timeout: 10_000 }),
      ]);
      return {
        ok: response.ok(),
        status: response.status(),
        message: await readStatusBody(response),
      };
    } catch (error) {
      // Either the click was swallowed by the reload/hydration (no request
      // left the page) or the click itself failed against a detached DOM.
      lastError = error instanceof Error ? error.message : String(error);
      await page.waitForLoadState("load").catch(() => undefined);
      await page.waitForTimeout(1_000);
    }
  }
  throw new Error(
    `Clicking "${label}" never produced a POST /api/orders/:id/status request ` +
      `(the click raced the admin page reload/hydration): ${lastError}`
  );
}

/**
 * Click "Confirm payment received" for a pending Interac order and wait for
 * the panel to show the order as paid (the action marks it paid and reloads).
 */
export async function confirmInteracPayment(page: Page): Promise<void> {
  const outcome = await clickStatusAction(
    page,
    "Confirm payment received",
    null
  );
  if (!outcome.ok) {
    throw new Error(
      `Confirming the Interac payment failed: HTTP ${outcome.status} ${
        outcome.message || "(no message)"
      }`
    );
  }
  await waitForStatusPanel(page, "paid");
}

/**
 * Click a job-status action, then wait for the database to reflect the new
 * status and for the admin page's post-action reload to settle on the new
 * state so the next action's button is rendered and enabled before the caller
 * clicks it.
 */
export async function changeJobStatus(
  page: Page,
  orderId: number,
  label: string,
  expectedJobStatus: string,
  currentJobStatus: string | null = null
): Promise<void> {
  const outcome = await clickStatusAction(page, label, currentJobStatus);
  if (!outcome.ok) {
    throw new Error(
      `Job status action "${label}" failed: HTTP ${outcome.status} ${
        outcome.message || "(no message)"
      }`
    );
  }
  await waitForJobStatus(page, orderId, expectedJobStatus);
  // The success path reloads the page; the panel line only renders the new
  // status after that reload has hydrated.
  await waitForStatusPanel(page, expectedJobStatus);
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
