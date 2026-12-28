import { expect, test } from "../support/fixtures";

/**
 * Regression guard for the `adminContext` fixture: with tracing enabled in the
 * project config (the real suite runs with `retain-on-failure`), creating the
 * second context must work and stay usable for admin pages.
 */
test.describe("adminContext fixture", () => {
  test("creates a traced admin context that can open a page", async ({
    adminContext,
  }) => {
    const adminPage = await adminContext.newPage();
    await adminPage.setContent("<h1>Admin fixture</h1>");
    await expect(
      adminPage.getByRole("heading", { name: "Admin fixture" })
    ).toBeVisible();
  });
});
