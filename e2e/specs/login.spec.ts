import { login, logout } from "../support/customer";
import { customerFixture } from "../support/data";
import { expect, test } from "../support/fixtures";

/**
 * Login/logout against the pre-created verified staging customer fixture
 * (`E2E_CUSTOMER_EMAIL` / `E2E_CUSTOMER_PASSWORD`). Skipped locally when the
 * fixture is not configured.
 */
const fixture = customerFixture();

test.describe("customer login/logout", () => {
  test.skip(!fixture, "E2E_CUSTOMER_EMAIL / E2E_CUSTOMER_PASSWORD not set");

  test("verified customer signs in and out", async ({ page }) => {
    const creds = fixture as { email: string; password: string };
    await login(page, creds.email, creds.password);
    await expect(page.getByText(creds.email)).toBeVisible();
    await logout(page);
  });

  test("wrong password shows the generic sign-in error", async ({ page }) => {
    const creds = fixture as { email: string; password: string };
    await page.goto("/account");
    await page.locator('input[type="email"]').fill(creds.email);
    await page
      .locator('input[autocomplete="current-password"]')
      .fill("definitely-not-the-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    const alert = page.getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 30_000 });
    await expect(alert).not.toBeEmpty();
  });
});
