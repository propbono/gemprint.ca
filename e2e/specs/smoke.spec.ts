import { expect, test } from "../support/fixtures";

test.describe("public smoke", () => {
  test("home page loads", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveTitle(/Gemprint/i);
    await expect(
      page.getByText("Free pickup in Toronto").first()
    ).toBeVisible();
  });

  test("a product page loads", async ({ page }) => {
    await page.goto("/print-products/business-cards");
    const card = page.locator('#products a[href*="/print-products/"]').first();
    await card.click();
    await expect(page.getByTestId("add-to-cart")).toBeVisible();
  });
});
