import type { Page } from "@playwright/test";
import { CANADIAN_ADDRESS, THROWAWAY_PDF } from "./data";
import { expect } from "./fixtures";

/**
 * Storefront customer-flow helpers: signup, sign-in/out, add-to-cart,
 * artwork attach and checkout. Selectors target the `name` attributes the
 * storefront forms render via React Hook Form (the stable identifiers — the
 * forms also emit `autoComplete` attributes in source), the `data-testid`
 * hooks the components expose, and the button/link/heading text as displayed.
 */

export type AddressInput = Partial<typeof CANADIAN_ADDRESS>;

/** Open the account page in "Create account" mode. */
export async function openSignup(page: Page): Promise<void> {
  await page.goto("/account");
  await page.getByRole("tab", { name: "Create account" }).click();
}

/** Fill and submit the signup form, then wait for the signed-in account page. */
export async function signup(
  page: Page,
  input: { name: string; email: string; password: string }
): Promise<void> {
  await openSignup(page);
  await page.locator('input[name="name"]').fill(input.name);
  await page.locator('input[name="email"]').fill(input.email);
  await page.locator('input[name="phone"]').fill("416-555-0100");
  await page.locator('input[name="password"]').fill(input.password);
  await page.locator('input[name="confirmPassword"]').fill(input.password);
  await page
    .getByRole("button", { name: "Create account", exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: "My Account", exact: true })
  ).toBeVisible();
}

/** Sign in as an existing customer and wait for the account page. */
export async function login(
  page: Page,
  email: string,
  password: string
): Promise<void> {
  await page.goto("/account");
  await page.getByRole("tab", { name: "Sign in" }).click();
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "My Account", exact: true })
  ).toBeVisible();
}

/** Sign out through the account page. */
export async function logout(page: Page): Promise<void> {
  await page.goto("/account");
  await page.getByRole("button", { name: "Sign out" }).click();
  // Wait for the client-side redirect home to finish (and the session-clearing
  // request to settle) before re-opening the account page.
  await page.waitForURL((url) => url.pathname === "/", { timeout: 30_000 });
  await page.goto("/account");
  await expect(page.getByRole("tab", { name: "Sign in" })).toBeVisible();
}

/** Navigate to the business-cards category and open its first product. */
export async function openFirstProduct(page: Page): Promise<void> {
  await page.goto("/print-products/business-cards");
  await page.locator('#products a[href*="/print-products/"]').first().click();
  await expect(page.getByTestId("add-to-cart")).toBeVisible();
}

/** Add the currently-open product to the cart (default "attach" artwork). */
export async function addToCart(page: Page): Promise<void> {
  await expect(page.getByTestId("add-to-cart")).toBeEnabled({
    timeout: 30_000,
  });
  await page.getByTestId("add-to-cart").click();
  await expect(
    page
      .locator('li[data-state="open"]')
      .filter({ hasText: "Added to cart" })
      .first()
  ).toBeVisible();
}

/** On the cart page, attach the throwaway PDF to the first line. */
export async function attachArtwork(page: Page): Promise<void> {
  await page.goto("/cart");
  await page.getByLabel("Upload print-ready PDF").setInputFiles({
    name: "throwaway-artwork.pdf",
    mimeType: "application/pdf",
    buffer: THROWAWAY_PDF,
  });
  await expect(page.getByText(/Attached:/)).toBeVisible({
    timeout: 30_000,
  });
}

/** Fill the checkout contact phone + shipping address (shipping is default). */
export async function fillCheckoutAddress(
  page: Page,
  address: AddressInput = {}
): Promise<void> {
  const value = { ...CANADIAN_ADDRESS, ...address };
  await page.locator('input[name="phone"]').fill("416-555-0100");
  await page
    .locator('input[name="shippingAddress.recipient"]')
    .fill(value.recipient ?? CANADIAN_ADDRESS.recipient);
  await page
    .locator('input[name="shippingAddress.line1"]')
    .fill(value.line1 ?? CANADIAN_ADDRESS.line1);
  await page
    .locator('input[name="shippingAddress.city"]')
    .fill(value.city ?? CANADIAN_ADDRESS.city);
  await page
    .locator('select[name="shippingAddress.province"]')
    .selectOption(value.province ?? CANADIAN_ADDRESS.province);
  await page
    .locator('input[name="shippingAddress.postalCode"]')
    .fill(value.postalCode ?? CANADIAN_ADDRESS.postalCode);
  await page
    .locator('input[name="shippingAddress.country"]')
    .fill(value.country ?? CANADIAN_ADDRESS.country);
}

/**
 * Full happy-path checkout up to the payment step: add a product, attach the
 * PDF and place the order. Returns after the payment-method step is visible.
 */
export async function checkoutToPaymentStep(page: Page): Promise<void> {
  await openFirstProduct(page);
  await addToCart(page);
  await attachArtwork(page);
  await page.getByRole("link", { name: "Checkout" }).click();
  await expect(
    page.getByRole("button", { name: "Continue to payment" })
  ).toBeVisible();
  await fillCheckoutAddress(page);
  await page.getByRole("button", { name: "Continue to payment" }).click();
  // The payment step appears once the order is placed.
  await expect(
    page.getByRole("button", { name: "Cancel payment and start over" })
  ).toBeVisible({ timeout: 30_000 });
}

/**
 * Select a payment rail by clicking its wrapping card. The radio input itself
 * is rendered `sr-only`, so `.check()` on it fails actionability; the user
 * (and this helper) clicks the visible card label instead.
 */
async function selectPaymentMethod(page: Page, label: string): Promise<void> {
  await page
    .locator("label")
    .filter({ has: page.locator('input[name="payment-method"]') })
    .filter({ hasText: label })
    .first()
    .click();
}

/** Select the Interac rail and land on the confirmation page. */
export async function payByInterac(page: Page): Promise<void> {
  await selectPaymentMethod(page, "Interac e-Transfer");
  await page
    .getByRole("button", { name: "Continue to payment instructions" })
    .click();
  await expect(
    page.getByRole("heading", { name: "Order confirmed" })
  ).toBeVisible({ timeout: 30_000 });
}

/** Select the Stripe rail and complete the hosted Checkout with a test card. */
export async function payByStripe(page: Page): Promise<void> {
  await selectPaymentMethod(page, "Card — Stripe");
  await page.getByRole("button", { name: "Pay now" }).click();

  // Stripe hosted Checkout (test mode) is an external domain.
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });

  const cardNumber = page
    .frameLocator('iframe[title="Card number"]')
    .getByPlaceholder(/card number|1234/i);
  await cardNumber.fill("4242 4242 4242 4242", { timeout: 30_000 });

  const expiry = page
    .frameLocator('iframe[title="Expiration date"]')
    .getByPlaceholder(/MM \/ YY|expiration/i);
  await expiry.fill("12 / 34", { timeout: 30_000 });

  const cvc = page.frameLocator('iframe[title="CVC"]').getByPlaceholder("CVC");
  await cvc.fill("123", { timeout: 30_000 });

  const postal = page
    .getByPlaceholder(/ZIP|postal/i)
    .or(page.getByPlaceholder("Postal code"))
    .first();
  await postal.fill("M5H 2N2", { timeout: 30_000 });

  await page.getByRole("button", { name: /pay/i }).click({ timeout: 30_000 });

  // Stripe redirects back to the staging confirmation page on success.
  await expect(
    page.getByRole("heading", { name: "Order confirmed" })
  ).toBeVisible({ timeout: 60_000 });
}

/** Read the `GEM-####` order number from the confirmation page. */
export async function confirmationOrderNumber(page: Page): Promise<string> {
  const text = await page
    .locator(".font-mono.font-bold", { hasText: "GEM-" })
    .first()
    .textContent();
  const match = text?.match(/GEM-\d+/);
  if (!match)
    throw new Error(
      `Could not find an order number on the page (${text ?? ""})`
    );
  return match[0];
}
