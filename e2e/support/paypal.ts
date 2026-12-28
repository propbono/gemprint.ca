import type { Frame, Locator, Page } from "@playwright/test";
import { adminApiHeaders } from "./admin";
import { CANADIAN_ADDRESS } from "./data";
import { STAGING_HOST } from "./env";
import { expect } from "./fixtures";

/**
 * PayPal sandbox helpers for the guest credit-card path.
 *
 * The PayPal approval page is a third-party, multi-step UI on
 * `*.paypal.com` (card fields are sometimes plain inputs, sometimes hosted
 * iframes), so selectors here are deliberately flexible: accessible names and
 * labels first, then placeholders / autocomplete / id-name fallbacks, scanned
 * across the main frame and every child frame. Timeouts are generous but
 * bounded, and a captcha / account-login gate fails the test loudly with a
 * description of the page that was actually rendered instead of silently
 * passing or hanging.
 */

const PAYPAL_HOST_RE = /(^|\.)paypal\.com$/i;
const PAYPAL_REDIRECT_TIMEOUT_MS = 60_000;
const CARD_FORM_TIMEOUT_MS = 60_000;
const PAYPAL_RETURN_TIMEOUT_MS = 90_000;

/** Guest card option on the PayPal landing page (button/link label). */
const GUEST_CARD_OPTION_RE =
  /debit or credit card|credit or debit card|credit card|pay with (a )?card|guest checkout/i;

/** Optional interstitial PayPal shows between the landing page and the form. */
const INTERSTITIAL_ACTION_RE =
  /continue to payment|agree (and|&) continue|accept and continue/i;

/** Final "pay" action on the card/review step. */
const SUBMIT_ACTION_RE =
  /agree\s*(and|&)\s*pay|^pay\b|pay now|complete (my )?payment|complete purchase|confirm (and )?pay|submit payment|^continue$/i;

/** Text that means a human-verification or account step we cannot automate. */
const CHALLENGE_TEXT_RE =
  /captcha|recaptcha|hcaptcha|confirm you(?:'re| are) (?:a )?human|verify your identity|confirm your identity|unusual activity|two-step verification|2-step verification|enter your password/i;

/**
 * The guest card form's opt-in account-creation / save-info checkbox. Left
 * checked, PayPal requires creating a PayPal account plus a 2-step
 * verification step, which can never complete in the sandbox — it must be
 * unchecked before paying.
 */
const ACCOUNT_CHECKBOX_RE =
  /create\s+(?:a\s+|an\s+|your\s+)?paypal\s+account|create\s+(?:an?\s+)?account|save my info|save (?:my|your|this) (?:info|information|details|card)|faster checkout|open (?:a|an) paypal account|sign up/i;
const ACCOUNT_CHECKBOX_TIMEOUT_MS = 20_000;

/** Sandbox test Visa card (the canonical PayPal sandbox buyer card). */
const SANDBOX_CARD_NUMBER = "4111111111111111";
const SANDBOX_CARD_EXPIRY = "12/34";
const SANDBOX_CARD_CVV = "123";
const SANDBOX_BILLING_PHONE = "416-555-0100";

type LocatorBuilder = (frame: Frame) => Locator;

type FieldSpec = {
  name: string;
  candidates: LocatorBuilder[];
};

const CARD_NUMBER_FIELD: FieldSpec = {
  name: "card number",
  candidates: [
    (f) => f.getByLabel(/card number/i),
    (f) => f.getByPlaceholder(/card number|1234/i),
    (f) => f.locator('input[autocomplete="cc-number"]'),
    (f) =>
      f.locator(
        'input[name="cardnumber" i], input[id="cardNumber" i], input[name="cardNumber" i]'
      ),
  ],
};

const CARD_EXPIRY_FIELD: FieldSpec = {
  name: "expiration date",
  candidates: [
    (f) => f.getByLabel(/expir/i),
    (f) => f.getByPlaceholder(/mm\s*\/?\s*yy|expir/i),
    (f) => f.locator('input[autocomplete="cc-exp"]'),
    (f) =>
      f.locator(
        'input[name="cardExpiry" i], input[id="cardExpiry" i], input[name="exp-date" i]'
      ),
  ],
};

const CARD_CVV_FIELD: FieldSpec = {
  name: "CVV / security code",
  candidates: [
    (f) => f.getByLabel(/cvv|cvc|security code/i),
    (f) => f.getByPlaceholder(/cvv|cvc|security code/i),
    (f) => f.locator('input[autocomplete="cc-csc"]'),
    (f) =>
      f.locator(
        'input[name="cardCvc" i], input[id="cardCvc" i], input[name="cvv" i], input[id="cvv" i]'
      ),
  ],
};

const CARD_NAME_FIELD: FieldSpec = {
  name: "cardholder name",
  candidates: [
    (f) => f.getByLabel(/name on (the )?card|cardholder name/i),
    (f) => f.getByPlaceholder(/name on (the )?card|cardholder/i),
    (f) => f.locator('input[autocomplete="cc-name"]'),
    (f) =>
      f.locator(
        'input[name="cardHolderName" i], input[id="cardHolderName" i], input[name="nameOnCard" i], input[id="nameOnCard" i]'
      ),
  ],
};

const EMAIL_FIELD: FieldSpec = {
  name: "email",
  candidates: [
    (f) => f.getByLabel(/e-?mail/i),
    (f) => f.getByPlaceholder(/e-?mail/i),
    (f) => f.locator('input[type="email"]'),
    (f) => f.locator('input[name="email" i], input[id="email" i]'),
  ],
};

const PHONE_FIELD: FieldSpec = {
  name: "phone",
  candidates: [
    (f) => f.getByLabel(/phone/i),
    (f) => f.getByPlaceholder(/phone/i),
    (f) => f.locator('input[type="tel"]'),
    (f) =>
      f.locator(
        'input[name="phone" i], input[id="phone" i], input[name="phoneNumber" i]'
      ),
  ],
};

const COUNTRY_FIELD: FieldSpec = {
  name: "country",
  candidates: [
    (f) => f.getByLabel(/country|region/i),
    (f) => f.getByPlaceholder(/country/i),
    (f) =>
      f.locator(
        'select[autocomplete="country"], select[name="country" i], select[id="country" i]'
      ),
  ],
};

const ADDRESS_LINE1_FIELD: FieldSpec = {
  name: "address line 1",
  candidates: [
    (f) => f.getByLabel(/address line 1|street address|^address$/i),
    (f) => f.getByPlaceholder(/address line 1|street/i),
    (f) => f.locator('input[autocomplete="address-line1"]'),
    (f) =>
      f.locator(
        'input[name="addressLine1" i], input[id="addressLine1" i], input[name="address1" i]'
      ),
  ],
};

const CITY_FIELD: FieldSpec = {
  name: "city",
  candidates: [
    (f) => f.getByLabel(/city/i),
    (f) => f.getByPlaceholder(/city/i),
    (f) => f.locator('input[autocomplete="address-level2"]'),
    (f) => f.locator('input[name="city" i], input[id="city" i]'),
  ],
};

const REGION_FIELD: FieldSpec = {
  name: "province / state",
  candidates: [
    (f) => f.getByLabel(/province|state/i),
    (f) => f.getByPlaceholder(/province|state/i),
    (f) => f.locator('select[autocomplete="address-level1"]'),
    (f) =>
      f.locator(
        'select[name="state" i], select[id="state" i], select[name="province" i]'
      ),
  ],
};

const POSTAL_FIELD: FieldSpec = {
  name: "postal code",
  candidates: [
    (f) => f.getByLabel(/postal code|zip/i),
    (f) => f.getByPlaceholder(/postal|zip/i),
    (f) => f.locator('input[autocomplete="postal-code"]'),
    (f) =>
      f.locator(
        'input[name="postalCode" i], input[id="postalCode" i], input[name="zip" i]'
      ),
  ],
};

const GUEST_CARD_OPTION_CANDIDATES: LocatorBuilder[] = [
  (f) => f.getByRole("button", { name: GUEST_CARD_OPTION_RE }),
  (f) => f.getByRole("link", { name: GUEST_CARD_OPTION_RE }),
  (f) =>
    f
      .locator('button, a, [role="button"]')
      .filter({ hasText: GUEST_CARD_OPTION_RE }),
];

const INTERSTITIAL_CANDIDATES: LocatorBuilder[] = [
  (f) => f.getByRole("button", { name: INTERSTITIAL_ACTION_RE }),
  (f) =>
    f
      .locator('button, a, [role="button"]')
      .filter({ hasText: INTERSTITIAL_ACTION_RE }),
];

const CONTINUE_CANDIDATES: LocatorBuilder[] = [
  (f) => f.getByRole("button", { name: /^(continue|next)$/i }),
  (f) =>
    f
      .locator('button, a, [role="button"]')
      .filter({ hasText: /^(continue|next)$/i }),
];

const SUBMIT_CANDIDATES: LocatorBuilder[] = [
  (f) => f.getByRole("button", { name: SUBMIT_ACTION_RE }),
  (f) =>
    f.locator('button, [role="button"]').filter({ hasText: SUBMIT_ACTION_RE }),
];

const ACCOUNT_CHECKBOX_CANDIDATES: LocatorBuilder[] = [
  (f) => f.getByRole("checkbox", { name: ACCOUNT_CHECKBOX_RE }),
  (f) => f.getByLabel(ACCOUNT_CHECKBOX_RE),
  (f) =>
    f
      .locator("label")
      .filter({ hasText: ACCOUNT_CHECKBOX_RE })
      .locator('input[type="checkbox"]'),
];

function firstVisibleInFrame(
  frame: Frame,
  candidates: LocatorBuilder[]
): Promise<Locator | null> {
  return (async () => {
    for (const build of candidates) {
      const locator = build(frame).first();
      try {
        if ((await locator.count()) === 0) continue;
        if (await locator.isVisible()) return locator;
      } catch {
        // Frame navigated or detached mid-scan — skip it.
      }
    }
    return null;
  })();
}

/** Find the first visible match for any candidate across all frames. */
async function findFirstVisible(
  page: Page,
  candidates: LocatorBuilder[]
): Promise<Locator | null> {
  for (const frame of page.frames()) {
    const found = await firstVisibleInFrame(frame, candidates);
    if (found) return found;
  }
  return null;
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** A short, non-sensitive description of what the PayPal page is showing. */
async function describePage(page: Page): Promise<string> {
  const headings: string[] = [];
  const buttons: string[] = [];
  let bodyText = "";
  for (const frame of page.frames()) {
    const frameHeadings = await frame
      .getByRole("heading")
      .allTextContents()
      .catch(() => []);
    const frameButtons = await frame
      .getByRole("button")
      .allTextContents()
      .catch(() => []);
    headings.push(...frameHeadings);
    buttons.push(...frameButtons);
    if (bodyText.length === 0) {
      bodyText = await frame
        .locator("body")
        .innerText({ timeout: 2_500 })
        .catch(() => "");
    }
  }
  const title = await page.title().catch(() => "(unavailable)");
  const list = (items: string[]) =>
    items
      .map(cleanText)
      .filter((text) => text.length > 0)
      .slice(0, 12)
      .join(" | ");
  return [
    `url=${page.url()}`,
    `title=${title}`,
    `headings=${list(headings)}`,
    `buttons=${list(buttons)}`,
    `text=${cleanText(bodyText).slice(0, 400)}`,
  ].join("\n");
}

/** Detect a captcha / verification / account-login gate on the PayPal page. */
async function detectChallenge(page: Page): Promise<string | null> {
  for (const frame of page.frames()) {
    const frameUrl = frame.url();
    if (/captcha|recaptcha|hcaptcha|\/challenge/i.test(frameUrl)) {
      return `challenge frame at ${frameUrl}`;
    }
    const text = await frame
      .locator("body")
      .innerText({ timeout: 2_500 })
      .catch(() => "");
    const match = text.match(CHALLENGE_TEXT_RE);
    if (match) return `page shows "${cleanText(match[0])}"`;
  }
  return null;
}

async function assertNotChallenged(page: Page, stage: string): Promise<void> {
  const challenge = await detectChallenge(page);
  if (!challenge) return;
  throw new Error(
    `PayPal sandbox gated the ${stage} step with a captcha/verification page that cannot be automated (${challenge}).\n${await describePage(page)}`
  );
}

function isStagingConfirmation(page: Page): boolean {
  try {
    const url = new URL(page.url());
    return (
      url.hostname.toLowerCase() === STAGING_HOST &&
      url.pathname.startsWith("/checkout/confirmation")
    );
  } catch {
    return false;
  }
}

/** Poll for the first visible match up to `timeoutMs` (null on timeout). */
async function findWithin(
  page: Page,
  candidates: LocatorBuilder[],
  timeoutMs: number
): Promise<Locator | null> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = await findFirstVisible(page, candidates);
    if (found) return found;
    await page.waitForTimeout(400);
  }
  return null;
}

/** Fill a field when present; `required` fields must exist on the page. */
async function fillField(
  page: Page,
  spec: FieldSpec,
  value: string,
  required = false
): Promise<boolean> {
  const locator = await findFirstVisible(page, spec.candidates);
  if (!locator) {
    if (required) {
      throw new Error(
        `PayPal sandbox card form is missing the ${spec.name} field.\n${await describePage(page)}`
      );
    }
    return false;
  }
  try {
    await locator.fill(value, { timeout: 30_000 });
  } catch (error) {
    throw new Error(
      `Could not fill the PayPal sandbox ${spec.name} field: ${
        error instanceof Error ? error.message : String(error)
      }`
    );
  }
  return true;
}

/** Fill a field only when it is present and still empty (billing address). */
async function fillIfPresentAndEmpty(
  page: Page,
  spec: FieldSpec,
  value: string
): Promise<void> {
  const locator = await findFirstVisible(page, spec.candidates);
  if (!locator) return;
  const current = await locator.inputValue().catch(() => "");
  if (current.trim().length > 0) return;
  await fillField(page, spec, value);
}

/**
 * PayPal formats the expiry as MM/YY but the mask varies (and some sandbox
 * builds strip the slash), so try the common spellings until the field holds
 * `12/34`.
 */
async function fillExpiryField(page: Page): Promise<void> {
  const locator = await findFirstVisible(page, CARD_EXPIRY_FIELD.candidates);
  if (!locator) {
    throw new Error(
      `PayPal sandbox card form is missing the expiration date field.\n${await describePage(page)}`
    );
  }
  for (const candidate of [SANDBOX_CARD_EXPIRY, "1234", "12 / 34"]) {
    await locator.fill(candidate, { timeout: 30_000 }).catch(() => {});
    const value = await locator.inputValue().catch(() => "");
    if (value.replace(/\D/g, "").includes("1234")) return;
  }
  const finalValue = await locator.inputValue().catch(() => "");
  throw new Error(
    `Could not fill the PayPal sandbox expiration date field (value after fill: "${finalValue}").`
  );
}

/** Select a dropdown option by text when the field is a `<select>`, else fill. */
async function chooseOrFill(
  page: Page,
  spec: FieldSpec,
  optionText: RegExp,
  fallback: string,
  optionValue: string
): Promise<void> {
  const locator = await findFirstVisible(page, spec.candidates);
  if (!locator) return;
  const tag = await locator
    .evaluate((el) => el.tagName.toLowerCase())
    .catch(() => "");
  const current = await locator.inputValue().catch(() => "");
  if (tag !== "select") {
    if (current.trim().length === 0) {
      await locator.fill(fallback, { timeout: 30_000 });
    }
    return;
  }
  if (current.trim().length > 0 && optionText.test(current)) return;
  const options = await locator.locator("option").allTextContents();
  const match = options.find((text) => optionText.test(cleanText(text)));
  if (match) {
    await locator
      .selectOption({ label: match })
      .catch(() => locator.selectOption(optionValue))
      .catch(() => {});
    return;
  }
  await locator.selectOption(optionValue).catch(() => {});
}

/** Click the PayPal rail on the Gemprint checkout payment step and start it. */
async function startPaypalCheckout(page: Page): Promise<void> {
  await page
    .locator("label")
    .filter({ has: page.locator('input[name="payment-method"]') })
    .filter({ hasText: "PayPal" })
    .first()
    .click();
  await page.getByRole("button", { name: "Pay now" }).click();
  try {
    await page.waitForURL((url) => PAYPAL_HOST_RE.test(url.hostname), {
      timeout: PAYPAL_REDIRECT_TIMEOUT_MS,
    });
  } catch {
    throw new Error(
      `Selecting PayPal did not redirect to the PayPal sandbox approval page.\n${await describePage(page)}`
    );
  }
}

/** Guest email-first variant: PayPal asks for the receipt email before the form. */
async function submitGuestEmailIfAsked(
  page: Page,
  email: string
): Promise<boolean> {
  const emailField = await findFirstVisible(page, EMAIL_FIELD.candidates);
  if (!emailField) return false;
  const continueButton = await findFirstVisible(page, CONTINUE_CANDIDATES);
  if (!continueButton) return false;
  await fillField(page, EMAIL_FIELD, email, true);
  await continueButton.click();
  await page.waitForTimeout(2_000);
  return true;
}

/**
 * Walk the PayPal landing/interstitial pages until the guest card form is
 * visible. Handles the "Pay with Debit or Credit Card" guest option and the
 * optional "Continue to payment" interstitial; fails loudly (with the page it
 * saw) on a captcha/account gate or when the form never appears.
 */
async function advanceToCardForm(page: Page, email: string): Promise<Locator> {
  const deadline = Date.now() + CARD_FORM_TIMEOUT_MS;
  let guestClicks = 0;
  let emailSubmits = 0;
  while (Date.now() < deadline) {
    await assertNotChallenged(page, "card entry");
    const cardNumber = await findFirstVisible(
      page,
      CARD_NUMBER_FIELD.candidates
    );
    if (cardNumber) return cardNumber;

    const guestOption = await findFirstVisible(
      page,
      GUEST_CARD_OPTION_CANDIDATES
    );
    if (guestOption && guestClicks < 3) {
      guestClicks += 1;
      await guestOption.click();
      await page.waitForTimeout(2_500);
      continue;
    }

    const interstitial = await findFirstVisible(page, INTERSTITIAL_CANDIDATES);
    if (interstitial) {
      await interstitial.click();
      await page.waitForTimeout(2_500);
      continue;
    }

    if (emailSubmits < 2 && (await submitGuestEmailIfAsked(page, email))) {
      emailSubmits += 1;
      continue;
    }

    await page.waitForTimeout(500);
  }
  throw new Error(
    `PayPal sandbox never presented the guest card-entry form.\n${await describePage(page)}`
  );
}

async function fillCardDetails(
  page: Page,
  email: string,
  cardholderName: string
): Promise<void> {
  await fillField(page, CARD_NUMBER_FIELD, SANDBOX_CARD_NUMBER, true);
  await fillExpiryField(page);
  await fillField(page, CARD_CVV_FIELD, SANDBOX_CARD_CVV, true);
  await fillIfPresentAndEmpty(page, CARD_NAME_FIELD, cardholderName);
  await fillIfPresentAndEmpty(page, EMAIL_FIELD, email);
  await fillIfPresentAndEmpty(page, PHONE_FIELD, SANDBOX_BILLING_PHONE);
}

async function fillBillingAddress(page: Page): Promise<void> {
  await chooseOrFill(page, COUNTRY_FIELD, /canada/i, "Canada", "CA");
  await fillIfPresentAndEmpty(
    page,
    ADDRESS_LINE1_FIELD,
    CANADIAN_ADDRESS.line1
  );
  await fillIfPresentAndEmpty(page, CITY_FIELD, CANADIAN_ADDRESS.city);
  await chooseOrFill(page, REGION_FIELD, /ontario|^on$/i, "ON", "ON");
  await fillIfPresentAndEmpty(page, POSTAL_FIELD, CANADIAN_ADDRESS.postalCode);
}

/**
 * Uncheck a located account-creation / save-info checkbox and verify it ended
 * up unchecked. A visible checkbox that refuses to uncheck means PayPal will
 * demand account creation + 2-step verification, so that always fails loudly.
 */
async function enforceUnchecked(page: Page, checkbox: Locator): Promise<void> {
  if (await checkbox.isChecked().catch(() => false)) {
    // Custom-styled checkboxes hide the input, so fall back to a forced
    // click when Playwright's actionability-checked uncheck() refuses.
    await checkbox.uncheck({ timeout: 10_000 }).catch(async () => {
      await checkbox.click({ force: true }).catch(() => {});
    });
  }
  if (await checkbox.isChecked().catch(() => false)) {
    throw new Error(
      `Could not uncheck the PayPal sandbox "Create an account" / "Save my info" checkbox; it is still checked.\n${await describePage(page)}`
    );
  }
}

/**
 * Locate the account-creation / save-info checkbox within `timeoutMs` and make
 * sure it is unchecked. `required` also fails loudly when the checkbox is not
 * rendered at all; otherwise only a visible checkbox that cannot be unchecked
 * fails the run.
 */
async function uncheckAccountCreation(
  page: Page,
  options: { required: boolean; timeoutMs: number }
): Promise<void> {
  const checkbox = await findWithin(
    page,
    ACCOUNT_CHECKBOX_CANDIDATES,
    options.timeoutMs
  );
  if (!checkbox) {
    if (options.required) {
      throw new Error(
        `PayPal sandbox card form did not show the "Create an account" / "Save my info" checkbox that must be unchecked before paying.\n${await describePage(page)}`
      );
    }
    return;
  }
  await enforceUnchecked(page, checkbox);
}

/** Uncheck the opt-in if a matching checkbox is visible right now. */
async function uncheckVisibleAccountCreation(page: Page): Promise<void> {
  const checkbox = await findFirstVisible(page, ACCOUNT_CHECKBOX_CANDIDATES);
  if (!checkbox) return;
  await enforceUnchecked(page, checkbox);
}

/** First visible `role="alert"` message, if PayPal rendered one. */
async function readPaypalFailure(page: Page): Promise<string | null> {
  for (const frame of page.frames()) {
    const alerts = await frame
      .locator('[role="alert"]')
      .allTextContents()
      .catch(() => []);
    const message = alerts.map(cleanText).find((text) => text.length > 0);
    if (message) return message;
  }
  return null;
}

/**
 * Click the PayPal pay/continue action (retrying across a review step) and
 * wait until the browser is back on the staging confirmation page.
 */
async function submitAndWaitForReturn(page: Page): Promise<void> {
  const deadline = Date.now() + PAYPAL_RETURN_TIMEOUT_MS;
  let clicks = 0;
  while (Date.now() < deadline) {
    if (isStagingConfirmation(page)) return;
    await assertNotChallenged(page, "payment approval");
    const failure = await readPaypalFailure(page);
    if (failure) {
      throw new Error(
        `PayPal sandbox reported a payment failure: "${failure}".\n${await describePage(page)}`
      );
    }
    // The opt-in can re-render or only appear on a later step (e.g. review),
    // so make sure no visible checkbox is left checked before clicking Pay.
    await uncheckVisibleAccountCreation(page);
    if (clicks < 3) {
      const button = await findFirstVisible(page, SUBMIT_CANDIDATES);
      const clickable = button && (await button.isEnabled().catch(() => false));
      if (button && clickable) {
        clicks += 1;
        await button.click({ timeout: 30_000 }).catch(() => {});
        await page.waitForTimeout(4_000);
        continue;
      }
    }
    await page.waitForTimeout(1_000);
  }
  throw new Error(
    `PayPal sandbox did not redirect back to ${STAGING_HOST}/checkout/confirmation.\n${await describePage(page)}`
  );
}

/**
 * Pay the current checkout order through the PayPal sandbox guest credit-card
 * path: select the PayPal rail, click "Pay now", land on the PayPal approval
 * page, choose the guest card option, uncheck the account-creation / save-info
 * checkbox, fill the sandbox test card + throwaway Canadian billing address,
 * submit, and wait for the redirect back to the staging confirmation page. No
 * PayPal login or secret is required.
 */
export async function payByPaypalGuestCard(
  page: Page,
  input: { email: string; cardholderName?: string }
): Promise<void> {
  const cardholderName = input.cardholderName ?? CANADIAN_ADDRESS.recipient;
  await startPaypalCheckout(page);
  await advanceToCardForm(page, input.email);
  // Must be off before paying: a checked opt-in requires PayPal account
  // creation + 2-step verification, which can never pass in the sandbox. This
  // pass is best-effort (the opt-in may only render on a later step); the
  // submit loop re-checks before every Pay click.
  await uncheckAccountCreation(page, {
    required: false,
    timeoutMs: ACCOUNT_CHECKBOX_TIMEOUT_MS,
  });
  await fillCardDetails(page, input.email, cardholderName);
  await fillBillingAddress(page);
  await submitAndWaitForReturn(page);
}

type AdminOrderSnapshot = {
  paymentStatus?: string | null;
  jobStatus?: string | null;
};

/**
 * Poll the admin order API until the order is paid on both axes (the shared
 * `markOrderPaid` claim flips `paymentStatus` to `paid` and promotes
 * `jobStatus` quote -> paid).
 */
export async function waitForOrderPaid(
  adminPage: Page,
  orderId: number
): Promise<void> {
  // Reuse the shared admin API headers (staging bypass + the same-origin
  // Origin/Sec-Fetch-Site headers Payload's CSRF check requires for the admin
  // cookie) so this read cannot drift from the other admin assertions.
  const read = async (): Promise<AdminOrderSnapshot> => {
    const response = await adminPage.request.get(
      `/api/orders/${orderId}?depth=0`,
      { headers: adminApiHeaders() }
    );
    if (!response.ok()) {
      throw new Error(
        `API ${response.status()} for /api/orders/${orderId}?depth=0`
      );
    }
    return (await response.json()) as AdminOrderSnapshot;
  };
  await expect
    .poll(
      async () => {
        const body = await read();
        return {
          paymentStatus: body.paymentStatus ?? null,
          jobStatus: body.jobStatus ?? null,
        };
      },
      { timeout: 90_000 }
    )
    .toEqual({ paymentStatus: "paid", jobStatus: "paid" });
}
