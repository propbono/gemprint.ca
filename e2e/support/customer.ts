import type { FrameLocator, Locator, Page } from "@playwright/test";
import { CANADIAN_ADDRESS, THROWAWAY_PDF, uniqueEmail } from "./data";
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
 * PDF (or choose "Design it for me") and place the order. Returns after the
 * payment-method step is visible.
 */
export async function checkoutToPaymentStep(
  page: Page,
  options: { artwork?: "attach" | "design" } = {}
): Promise<void> {
  const artwork = options.artwork ?? "attach";
  await openFirstProduct(page);
  if (artwork === "design") {
    await page.getByTestId("artwork-option-design").click();
  }
  await addToCart(page);
  if (artwork === "attach") {
    await attachArtwork(page);
  } else {
    await page.goto("/cart");
  }
  await page.getByRole("link", { name: "Checkout" }).click();
  await expect(
    page.getByRole("button", { name: "Continue to payment" })
  ).toBeVisible();
  if (artwork === "design") {
    await expect(
      page.getByTestId("checkout-line-design-service")
    ).toBeVisible();
    await expect(page.getByTestId("summary-design-service")).toBeVisible();
  }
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

/**
 * Fill the billing postal / ZIP code on Stripe's hosted Checkout.
 *
 * The current Checkout layout renders this input with **no accessible name at
 * all**: the page snapshot shows a bare `- textbox [ref=…]` right after the
 * billing Country combobox (no label, no aria-label, no placeholder), so
 * `getByRole("textbox", { name: /(zip|postal) code/i })` never matches. Try the
 * stable attributes Stripe still emits (accessible name, placeholder,
 * `autocomplete="postal-code"`, a "postal"/"zip" name), and as a last resort
 * pick the single remaining empty, non-card input in the payment-method group
 * (the card fields have already been filled by the time this runs). Every step
 * is bounded so a Stripe layout change fails with a clear message rather than
 * hanging.
 */
async function fillStripePostalCode(
  checkout: FrameLocator,
  postalCode: string
): Promise<void> {
  const candidates: Locator[] = [
    checkout.getByRole("textbox", { name: /(zip|postal) code/i }),
    checkout.getByPlaceholder(/postal|zip/i),
    checkout.locator('input[autocomplete="postal-code"]'),
    checkout.locator('input[name*="postal" i], input[name*="zip" i]'),
  ];

  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    for (const candidate of candidates) {
      const first = candidate.first();
      if (
        (await first.count()) > 0 &&
        (await first.isVisible().catch(() => false))
      ) {
        await first.fill(postalCode, { timeout: 30_000 });
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }

  // Fallback: the unnamed billing textbox. Card number, expiry, security code,
  // name on card and email are all filled before this point, so the postal
  // input is the only empty non-card input left in the payment form.
  const billingInputs = checkout
    .getByRole("group", { name: /payment method/i })
    .locator(
      'input:not([type="checkbox"]):not([type="radio"]):not([type="hidden"])'
    );
  const index = await billingInputs.evaluateAll((elements) =>
    elements.findIndex((element) => {
      const input = element as HTMLInputElement;
      const autocomplete = (
        input.getAttribute("autocomplete") ?? ""
      ).toLowerCase();
      if (autocomplete.startsWith("cc-") || autocomplete === "email") {
        return false;
      }
      return input.type !== "email" && input.value.trim() === "";
    })
  );
  if (index >= 0) {
    await billingInputs.nth(index).fill(postalCode, { timeout: 30_000 });
    return;
  }

  throw new Error(
    "Could not find the Stripe billing postal-code field: no accessible name, " +
      'placeholder, autocomplete="postal-code" or postal/zip name matched, and no ' +
      "empty non-card billing input remained to fill."
  );
}

/**
 * Select the Stripe rail and complete the hosted Checkout with a test card.
 *
 * Stripe's hosted page is a cross-origin, Stripe-controlled layout rendered in
 * untitled iframes: a currency selector, plus one payment form holding the
 * contact, card and billing fields (the old `iframe[title="Card number"]`
 * wrappers are gone). `page.frameLocator()` with no selector searches the main
 * frame and every iframe on the page, and the locators below match the
 * accessible names the form renders, so they do not depend on the hashed
 * `elements-inner-*` frame names. Each name is unique across the frames.
 */
export async function payByStripe(
  page: Page,
  options: { email?: string } = {}
): Promise<void> {
  await selectPaymentMethod(page, "Card — Stripe");
  await page.getByRole("button", { name: "Pay now" }).click();

  // Stripe hosted Checkout (test mode) is an external domain.
  await page.waitForURL(/checkout\.stripe\.com/, { timeout: 30_000 });

  const checkout = page.frameLocator();

  // The Checkout Session is billed in CAD, but the currency selector defaults
  // to the converted US total. Pick the Canadian option when that selector is
  // shown (it is absent on single-currency layouts); the radio input is
  // visually hidden behind its label, so click the visible "CA$…" label.
  const cadOption = checkout.getByRole("radio", { name: /CA\s*CA\$/i });
  const currencySelectorShown = await cadOption
    .waitFor({ state: "visible", timeout: 20_000 })
    .then(() => true)
    .catch(() => false);
  if (currencySelectorShown) {
    await checkout.getByText(/^CA\$/).first().click({ timeout: 15_000 });
    await expect(cadOption).toBeChecked({ timeout: 15_000 });
  }

  // Wait for the payment form iframe, then fill the fields by accessible name.
  const cardNumber = checkout.getByRole("textbox", { name: /card number/i });
  await cardNumber.waitFor({ state: "visible", timeout: 60_000 });
  await cardNumber.fill("4242 4242 4242 4242", { timeout: 30_000 });

  await checkout
    .getByRole("textbox", { name: /^email$/i })
    .fill(options.email ?? uniqueEmail(), { timeout: 30_000 });
  await checkout
    .getByRole("textbox", { name: /expiration/i })
    .fill("12 / 34", { timeout: 30_000 });
  await checkout
    .getByRole("textbox", { name: /security code/i })
    .fill("123", { timeout: 30_000 });
  await checkout
    .getByRole("textbox", { name: /name on card/i })
    .fill("E2E Tester", { timeout: 30_000 });

  // Stripe defaults billing to the United States; the test customer is in
  // Canada, so select it and use the Canadian postal code field it swaps in.
  await checkout
    .getByRole("combobox", { name: /^country$/i })
    .selectOption("Canada", { timeout: 30_000 });
  await fillStripePostalCode(checkout, "M5H 2N2");

  // "Save my information for faster checkout" (Link enrollment) is checked by
  // default and then requires a mobile number; the test has no use for a Link
  // account, so opt out when the checkbox is rendered.
  const saveInfo = checkout.getByRole("checkbox", {
    name: /save my information/i,
  });
  if ((await saveInfo.count()) > 0 && (await saveInfo.isChecked())) {
    await saveInfo.uncheck({ timeout: 15_000 });
  }

  await checkout
    .getByRole("button", { name: "Pay", exact: true })
    .click({ timeout: 30_000 });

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
