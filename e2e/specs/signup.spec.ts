import {
  addToCart,
  attachArtwork,
  fillCheckoutAddress,
  openFirstProduct,
  signup,
} from "../support/customer";
import { SIGNUP_PASSWORD, uniqueEmail, uniqueName } from "../support/data";
import { expect, test } from "../support/fixtures";

/**
 * Signup → signed in but unverified → checkout is blocked with the
 * verification message and a resend action; the unverified customer cannot
 * place an order.
 */
test.describe("signup and email-verification gate", () => {
  test("unverified signup is blocked from placing an order", async ({
    page,
  }) => {
    const email = uniqueEmail();

    await signup(page, {
      name: uniqueName(),
      email,
      password: SIGNUP_PASSWORD,
    });

    // Signed in, but the account page shows the verify-email notice.
    await expect(page.getByTestId("verify-email-notice")).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Resend verification email" })
    ).toBeVisible();

    // A cart with artwork attached still cannot be checked out.
    await openFirstProduct(page);
    await addToCart(page);
    await attachArtwork(page);
    await page.getByRole("link", { name: "Checkout" }).click();
    await expect(
      page.getByRole("button", { name: "Continue to payment" })
    ).toBeVisible();
    await fillCheckoutAddress(page);
    await page.getByRole("button", { name: "Continue to payment" }).click();

    // The order is refused with the verification message + a resend action.
    // Scope to the inline checkout error (role="alert") — the same message
    // also appears in the toast and its aria-live status span, so a bare
    // getByText matches several elements and fails the strict-mode check.
    await expect(
      page.getByRole("alert").filter({
        hasText: /verify your email address before placing an order/i,
      })
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      page.getByRole("button", { name: "Resend verification email" })
    ).toBeVisible();
  });
});
