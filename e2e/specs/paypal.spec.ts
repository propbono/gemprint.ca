import { test } from "../support/fixtures";

/**
 * PayPal (sandbox) is configured on staging, but the hosted PayPal approval
 * flow is not automated reliably: the sandbox login/approval pages drive a
 * captcha and a shifting multi-step UI that would make the suite flaky. A
 * manual checklist is documented in the README instead.
 */
test.describe("PayPal sandbox payment", () => {
  test.skip(
    true,
    "PayPal sandbox checkout is flaky to automate (captcha + shifting approval UI); see README manual checklist"
  );

  test("covers the PayPal sandbox flow", async () => {
    // Intentionally empty: the whole describe block is skipped above.
  });
});
