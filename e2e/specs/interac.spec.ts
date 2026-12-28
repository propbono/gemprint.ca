import {
  adminLogin,
  confirmInteracPayment,
  lookupOrderId,
  newAdminContext,
  openOrderEdit,
  waitForJobStatus,
} from "../support/admin";
import {
  checkoutToPaymentStep,
  confirmationOrderNumber,
  login,
  payByInterac,
} from "../support/customer";
import { adminFixture, customerFixture } from "../support/data";
import { expect, test } from "../support/fixtures";

const customer = customerFixture();
const admin = adminFixture();

/**
 * Interac e-Transfer (manual rail): the confirmation page shows the transfer
 * instructions, then an operator confirms receipt in admin and the order
 * becomes paid.
 */
test.describe("Interac e-Transfer payment", () => {
  test.skip(
    !(customer && admin),
    "E2E_CUSTOMER_* / E2E_ADMIN_* fixtures not set"
  );

  test("operator confirms an Interac payment and the order becomes paid", async ({
    page,
    browser,
  }) => {
    const creds = customer as { email: string; password: string };
    await login(page, creds.email, creds.password);
    await checkoutToPaymentStep(page);
    await payByInterac(page);

    const orderNumber = await confirmationOrderNumber(page);
    await expect(page.getByText("Pay by Interac e-Transfer")).toBeVisible();

    const adminContext = await newAdminContext(browser);
    const adminPage = await adminContext.newPage();
    try {
      await adminLogin(
        adminPage,
        (admin as { email: string; password: string }).email,
        (admin as { email: string; password: string }).password
      );
      const orderId = await lookupOrderId(adminPage, orderNumber);
      await openOrderEdit(adminPage, orderId, orderNumber);
      await confirmInteracPayment(adminPage);
      await waitForJobStatus(adminPage, orderId, "paid");
    } finally {
      await adminContext.close();
    }
  });
});
