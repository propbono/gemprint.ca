import {
  checkoutToPaymentStep,
  confirmationOrderNumber,
  login,
  payByInterac,
} from "../support/customer";
import { customerFixture } from "../support/data";
import { expect, test } from "../support/fixtures";

const fixture = customerFixture();

/**
 * Verified-customer checkout: add a product, attach throwaway artwork, place
 * the order (Interac manual rail so no real payment is attempted), then verify
 * the confirmation page and the account order detail both show the order.
 */
test.describe("storefront checkout and order placement", () => {
  test.skip(!fixture, "E2E_CUSTOMER_EMAIL / E2E_CUSTOMER_PASSWORD not set");

  test("places an order and shows it on confirmation and account detail", async ({
    page,
  }) => {
    const creds = fixture as { email: string; password: string };
    await login(page, creds.email, creds.password);

    await checkoutToPaymentStep(page);
    await payByInterac(page);

    const orderNumber = await confirmationOrderNumber(page);
    await expect(page.getByText("Pay by Interac e-Transfer")).toBeVisible();

    await page.goto(`/account/orders/${orderNumber}`);
    await expect(
      page.getByText(orderNumber, { exact: true }).first()
    ).toBeVisible();
  });
});
