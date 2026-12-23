import { afterEach, describe, expect, it } from "vitest";
import {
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
});
