import { describe, expect, it } from "vitest";
import {
  DEFAULT_PAYMENT_METHODS_SUMMARY,
  joinPaymentMethods,
  paymentMethodCopyLabel,
  paymentMethodsSummary,
  resolvePaymentMethodsSummary,
} from "./copy";

describe("paymentMethodCopyLabel", () => {
  it("maps the built-in rail ids to customer-facing phrases", () => {
    expect(paymentMethodCopyLabel("stripe", "Card — Stripe")).toBe(
      "card via Stripe"
    );
    expect(paymentMethodCopyLabel("paypal", "PayPal")).toBe("PayPal");
    expect(paymentMethodCopyLabel("interac", "Interac e-Transfer")).toBe(
      "Interac e-Transfer"
    );
  });

  it("falls back to the provider label, then the id, for unknown rails", () => {
    expect(paymentMethodCopyLabel("future", "Future Pay")).toBe("Future Pay");
    expect(paymentMethodCopyLabel("future", "  ")).toBe("future");
  });
});

describe("joinPaymentMethods", () => {
  it("joins one, two, or three labels as an English list", () => {
    expect(joinPaymentMethods(["PayPal"])).toBe("PayPal");
    expect(joinPaymentMethods(["PayPal", "Interac e-Transfer"])).toBe(
      "PayPal or Interac e-Transfer"
    );
    expect(
      joinPaymentMethods(["card via Stripe", "PayPal", "Interac e-Transfer"])
    ).toBe("card via Stripe, PayPal, or Interac e-Transfer");
    expect(joinPaymentMethods([])).toBe("");
  });
});

describe("paymentMethodsSummary", () => {
  it("includes PayPal only when it is in the enabled list", () => {
    expect(
      paymentMethodsSummary([
        { id: "stripe", label: "Card — Stripe" },
        { id: "paypal", label: "PayPal" },
        { id: "interac", label: "Interac e-Transfer" },
      ])
    ).toBe("card via Stripe, PayPal, or Interac e-Transfer");

    const withoutPaypal = paymentMethodsSummary([
      { id: "stripe", label: "Card — Stripe" },
      { id: "interac", label: "Interac e-Transfer" },
    ]);
    expect(withoutPaypal).toBe("card via Stripe or Interac e-Transfer");
    expect(withoutPaypal).not.toContain("PayPal");
  });

  it("returns null when no rail is enabled", () => {
    expect(paymentMethodsSummary([])).toBeNull();
  });
});

describe("resolvePaymentMethodsSummary", () => {
  it("keeps the historical fallback when the caller did not supply rails", () => {
    expect(resolvePaymentMethodsSummary(undefined)).toBe(
      DEFAULT_PAYMENT_METHODS_SUMMARY
    );
    expect(resolvePaymentMethodsSummary(undefined)).not.toContain("PayPal");
  });

  it("returns null for an explicit empty enabled-rail list", () => {
    expect(resolvePaymentMethodsSummary([])).toBeNull();
  });
});
