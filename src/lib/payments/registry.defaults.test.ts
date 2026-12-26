import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  getEnabledPaymentMethodSummary,
  getEnabledPaymentProviders,
  getPaymentMethodOptions,
  getPaymentProvider,
} from "./registry";

/**
 * The default registry (module-level registrations, no reset): Interac
 * e-Transfer is always available, Stripe appears only when its secret key is
 * present, and checkout receives both as serializable method options.
 */

const originalEnv = { ...process.env };

beforeEach(() => {
  // Keep the default-registry assertions deterministic regardless of any
  // PayPal credentials in the host environment.
  process.env.PAYPAL_CLIENT_ID = "";
  process.env.PAYPAL_CLIENT_SECRET = "";
  process.env.PAYPAL_WEBHOOK_ID = "";
  process.env.PAYPAL_PAYMENTS_ENABLED = "";
});

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("default payment registry", () => {
  it("registers Interac e-Transfer as a manual rail that is enabled by default", () => {
    const interac = getPaymentProvider("interac");
    expect(interac).toBeDefined();
    expect(interac?.label).toBe("Interac e-Transfer");
    expect(interac?.mode).toBe("manual");
    expect(interac?.enabled()).toBe(true);
  });

  it("shows Interac e-Transfer even when no Stripe key is present", () => {
    process.env.STRIPE_SECRET_KEY = "";
    const options = getPaymentMethodOptions();
    expect(options.map((option) => option.id)).toEqual(["interac"]);
    expect(options[0]).toEqual({
      id: "interac",
      label: "Interac e-Transfer",
      description: expect.any(String),
      mode: "manual",
    });
  });

  it("shows both rails when a Stripe key is present", () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    process.env.STRIPE_PAYMENTS_ENABLED = "";
    process.env.PAYMENTS_ENABLED = "";

    const ids = getEnabledPaymentProviders().map((provider) => provider.id);
    expect(ids).toContain("stripe");
    expect(ids).toContain("interac");

    const options = getPaymentMethodOptions();
    expect(options.map((option) => option.id)).toEqual(["stripe", "interac"]);
    expect(options.map((option) => option.mode)).toEqual([
      "automatic",
      "manual",
    ]);
  });

  it("hides Interac e-Transfer when INTERAC_ETRANSFER_ENABLED is false", () => {
    process.env.INTERAC_ETRANSFER_ENABLED = "false";
    expect(
      getEnabledPaymentProviders().some((provider) => provider.id === "interac")
    ).toBe(false);
  });

  it("hides PayPal when its credentials are absent even if its flag is on", () => {
    process.env.STRIPE_SECRET_KEY = "";
    process.env.PAYPAL_PAYMENTS_ENABLED = "true";
    process.env.PAYPAL_WEBHOOK_ID = "paypal_webhook_id";
    expect(
      getEnabledPaymentProviders().some((provider) => provider.id === "paypal")
    ).toBe(false);
    expect(
      getPaymentMethodOptions().some((option) => option.id === "paypal")
    ).toBe(false);
  });

  it("hides PayPal when PAYPAL_WEBHOOK_ID is missing even with credentials", () => {
    process.env.STRIPE_SECRET_KEY = "";
    process.env.PAYPAL_CLIENT_ID = "paypal_client_id";
    process.env.PAYPAL_CLIENT_SECRET = "paypal_client_secret";

    expect(
      getEnabledPaymentProviders().some((provider) => provider.id === "paypal")
    ).toBe(false);
    expect(
      getPaymentMethodOptions().some((option) => option.id === "paypal")
    ).toBe(false);
  });

  it("shows PayPal as an automatic rail when both credentials and a webhook id are present", () => {
    process.env.STRIPE_SECRET_KEY = "";
    process.env.PAYPAL_CLIENT_ID = "paypal_client_id";
    process.env.PAYPAL_CLIENT_SECRET = "paypal_client_secret";
    process.env.PAYPAL_WEBHOOK_ID = "paypal_webhook_id";

    const options = getPaymentMethodOptions();
    expect(options.map((option) => option.id)).toEqual(["paypal", "interac"]);
    expect(options[0]).toEqual({
      id: "paypal",
      label: "PayPal",
      description: expect.any(String),
      mode: "automatic",
    });
  });

  it("orders all three rails Stripe, PayPal, Interac when everything is configured", () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    process.env.PAYPAL_CLIENT_ID = "paypal_client_id";
    process.env.PAYPAL_CLIENT_SECRET = "paypal_client_secret";
    process.env.PAYPAL_WEBHOOK_ID = "paypal_webhook_id";

    expect(getPaymentMethodOptions().map((option) => option.id)).toEqual([
      "stripe",
      "paypal",
      "interac",
    ]);
  });

  it("hides PayPal when PAYPAL_PAYMENTS_ENABLED is false", () => {
    process.env.PAYPAL_CLIENT_ID = "paypal_client_id";
    process.env.PAYPAL_CLIENT_SECRET = "paypal_client_secret";
    process.env.PAYPAL_WEBHOOK_ID = "paypal_webhook_id";
    process.env.PAYPAL_PAYMENTS_ENABLED = "false";
    expect(
      getEnabledPaymentProviders().some((provider) => provider.id === "paypal")
    ).toBe(false);
  });

  it("hides every rail when the global PAYMENTS_ENABLED kill switch is off", () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    process.env.PAYPAL_CLIENT_ID = "paypal_client_id";
    process.env.PAYPAL_CLIENT_SECRET = "paypal_client_secret";
    process.env.PAYPAL_WEBHOOK_ID = "paypal_webhook_id";
    process.env.PAYMENTS_ENABLED = "false";
    expect(getPaymentMethodOptions()).toEqual([]);
  });

  it("includes PayPal in the customer-facing payment summary only when enabled", () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_123";
    expect(getEnabledPaymentMethodSummary()).toBe(
      "card via Stripe or Interac e-Transfer"
    );

    process.env.PAYPAL_CLIENT_ID = "paypal_client_id";
    process.env.PAYPAL_CLIENT_SECRET = "paypal_client_secret";
    process.env.PAYPAL_WEBHOOK_ID = "paypal_webhook_id";
    expect(getEnabledPaymentMethodSummary()).toBe(
      "card via Stripe, PayPal, or Interac e-Transfer"
    );

    process.env.PAYPAL_PAYMENTS_ENABLED = "false";
    expect(getEnabledPaymentMethodSummary()).toBe(
      "card via Stripe or Interac e-Transfer"
    );
  });

  it("returns null for the summary when every rail is hidden", () => {
    process.env.INTERAC_ETRANSFER_ENABLED = "false";
    process.env.STRIPE_SECRET_KEY = "";
    expect(getEnabledPaymentMethodSummary()).toBeNull();
  });
});
