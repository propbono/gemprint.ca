import {
  adminLogin,
  lookupOrderId,
  waitForEmailStatus,
} from "../support/admin";
import {
  checkoutToPaymentStep,
  confirmationOrderNumber,
  login,
} from "../support/customer";
import { adminFixture, customerFixture } from "../support/data";
import { expectedOrderEmailStatus } from "../support/env";
import { expect, test } from "../support/fixtures";
import { payByPaypalGuestCard, waitForOrderPaid } from "../support/paypal";

const customer = customerFixture();
const admin = adminFixture();
const expectedStatus = expectedOrderEmailStatus();

/**
 * PayPal sandbox payment through the guest credit-card path: the PayPal rail
 * redirects to the PayPal sandbox approval page, the guest card form is paid
 * with the sandbox test Visa (unchecking the account-creation / save-info
 * opt-in), the browser returns to the staging confirmation page, the order
 * converges to paid, and the payment-receipt email-log row reaches the
 * expected status (sent when order emails are enabled + redirected, skipped
 * while the staging switch is off) — mirroring the Stripe spec.
 *
 * Precondition: the PayPal sandbox account allows guest checkout ("pay
 * without a PayPal account"). If the sandbox instead gates the flow behind a
 * captcha / account login, the helper fails loudly with the page it saw rather
 * than silently passing.
 */
test.describe("PayPal sandbox card payment", () => {
  test.skip(
    !(customer && admin),
    "E2E_CUSTOMER_* / E2E_ADMIN_* fixtures not set"
  );

  test("pays by guest card and records a payment-receipt email-log row", async ({
    page,
    adminContext,
  }) => {
    // Third-party approval pages (PayPal sandbox, several steps) plus the
    // admin convergence poll legitimately need more than the default budget.
    test.setTimeout(300_000);
    const creds = customer as { email: string; password: string };
    await login(page, creds.email, creds.password);
    await checkoutToPaymentStep(page);
    await payByPaypalGuestCard(page, { email: creds.email });

    const orderNumber = await confirmationOrderNumber(page);

    const adminPage = await adminContext.newPage();
    await adminLogin(
      adminPage,
      (admin as { email: string; password: string }).email,
      (admin as { email: string; password: string }).password
    );
    // The order-paid poll is the source of truth: the confirmation page's
    // client poller stops refreshing after ~30s, so reload once the order is
    // paid instead of waiting on a possibly frozen "Confirming…" state.
    const orderId = await lookupOrderId(adminPage, orderNumber);
    await waitForOrderPaid(adminPage, orderId);
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.getByText(/Payment received/)).toBeVisible({
      timeout: 60_000,
    });
    await waitForEmailStatus(
      adminPage,
      orderId,
      "payment-receipt",
      expectedStatus
    );
  });
});
