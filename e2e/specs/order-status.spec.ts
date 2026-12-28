import {
  adminLogin,
  changeJobStatus,
  confirmInteracPayment,
  emailPanelRow,
  lookupOrderId,
  newAdminContext,
  openOrderEdit,
  orderEmails,
  resendButton,
  waitForEmailStatus,
  waitForJobStatus,
} from "../support/admin";
import {
  checkoutToPaymentStep,
  confirmationOrderNumber,
  login,
  payByInterac,
} from "../support/customer";
import { adminFixture, customerFixture } from "../support/data";
import { expectedOrderEmailStatus } from "../support/env";
import { expect, test } from "../support/fixtures";

const customer = customerFixture();
const admin = adminFixture();
const expectedStatus = expectedOrderEmailStatus();
const statusLabel = expectedStatus === "sent" ? "Sent" : "Skipped";

/**
 * Operator order-status flow: confirm an Interac payment, then move the order
 * through shipped and cancelled and assert the corresponding email-log rows
 * (sent through the redirect when order emails are enabled, skipped when the
 * staging switch is off) appear in the admin Emails panel, and that resend
 * works when sends are enabled.
 */
test.describe("operator order-status flow and email log", () => {
  test.skip(
    !(customer && admin),
    "E2E_CUSTOMER_* / E2E_ADMIN_* fixtures not set"
  );

  test("status changes emit shipped-tracking and order-cancelled emails", async ({
    page,
    browser,
  }) => {
    const creds = customer as { email: string; password: string };
    await login(page, creds.email, creds.password);
    await checkoutToPaymentStep(page);
    await payByInterac(page);
    const orderNumber = await confirmationOrderNumber(page);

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
      await adminPage.waitForLoadState("load");

      await changeJobStatus(
        adminPage,
        orderId,
        "In production",
        "in_production"
      );
      await changeJobStatus(adminPage, orderId, "Shipped", "shipped");
      await waitForEmailStatus(
        adminPage,
        orderId,
        "shipped-tracking",
        expectedStatus
      );

      await expect(
        adminPage.getByText("Shipped / tracking", { exact: true })
      ).toBeVisible();
      await expect(
        emailPanelRow(adminPage, "Shipped / tracking").getByText(statusLabel, {
          exact: true,
        })
      ).toBeVisible();

      await changeJobStatus(adminPage, orderId, "Cancelled", "cancelled");
      await waitForEmailStatus(
        adminPage,
        orderId,
        "order-cancelled",
        expectedStatus
      );
      await expect(
        adminPage.getByText("Order cancelled", { exact: true })
      ).toBeVisible();

      // Resend re-sends and increments attempts — only meaningful when order
      // emails are enabled (+ redirected); the endpoint 503s when disabled.
      if (expectedStatus === "sent") {
        const before = (await orderEmails(adminPage, orderId)).find(
          (row) => row.type === "shipped-tracking"
        );
        const attemptsBefore = before?.attempts ?? 0;
        await resendButton(adminPage, "Shipped / tracking").click();
        await expect
          .poll(
            async () => {
              const rows = await orderEmails(adminPage, orderId);
              return (
                rows.find((row) => row.type === "shipped-tracking")?.attempts ??
                0
              );
            },
            { timeout: 60_000 }
          )
          .toBeGreaterThan(attemptsBefore);
      }
    } finally {
      await adminContext.close();
    }
  });
});
