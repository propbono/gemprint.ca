import {
  adminLogin,
  lookupOrderId,
  waitForEmailStatus,
} from "../support/admin";
import {
  checkoutToPaymentStep,
  confirmationOrderNumber,
  login,
  payByStripe,
} from "../support/customer";
import { adminFixture, customerFixture } from "../support/data";
import { expectedOrderEmailStatus } from "../support/env";
import { expect, test } from "../support/fixtures";

const customer = customerFixture();
const admin = adminFixture();
const expectedStatus = expectedOrderEmailStatus();

/**
 * Stripe test-mode payment: hosted Checkout is paid with the canonical test
 * card, the order converges to paid, and the payment-receipt email-log row
 * reaches the expected status (sent when order emails are enabled + redirected,
 * skipped while the staging switch is off).
 */
test.describe("Stripe test-mode payment", () => {
  test.skip(
    !(customer && admin),
    "E2E_CUSTOMER_* / E2E_ADMIN_* fixtures not set"
  );

  test("pays by card and records a payment-receipt email-log row", async ({
    page,
    adminContext,
  }) => {
    const creds = customer as { email: string; password: string };
    await login(page, creds.email, creds.password);
    await checkoutToPaymentStep(page);
    await payByStripe(page, { email: creds.email });

    const orderNumber = await confirmationOrderNumber(page);
    await expect(page.getByText(/Payment received/)).toBeVisible({
      timeout: 60_000,
    });

    const adminPage = await adminContext.newPage();
    await adminLogin(
      adminPage,
      (admin as { email: string; password: string }).email,
      (admin as { email: string; password: string }).password
    );
    const orderId = await lookupOrderId(adminPage, orderNumber);
    await waitForEmailStatus(
      adminPage,
      orderId,
      "payment-receipt",
      expectedStatus
    );
  });

  // Regression for GEM-1537/GEM-1539: an order carrying the "Design it for me"
  // fee broke Stripe start() because the fee was missing from the Checkout
  // line items, so the amount-mismatch guard refused every design-service
  // order. The plain card test above only ever attaches artwork (fee 0).
  test("pays an order with a design-service fee by card", async ({
    page,
    adminContext,
  }) => {
    const creds = customer as { email: string; password: string };
    await login(page, creds.email, creds.password);
    await checkoutToPaymentStep(page, { artwork: "design" });
    await payByStripe(page, { email: creds.email });

    const orderNumber = await confirmationOrderNumber(page);
    await expect(page.getByText(/Payment received/)).toBeVisible({
      timeout: 60_000,
    });

    const adminPage = await adminContext.newPage();
    await adminLogin(
      adminPage,
      (admin as { email: string; password: string }).email,
      (admin as { email: string; password: string }).password
    );
    const orderId = await lookupOrderId(adminPage, orderNumber);
    await waitForEmailStatus(
      adminPage,
      orderId,
      "payment-receipt",
      expectedStatus
    );
  });
});
