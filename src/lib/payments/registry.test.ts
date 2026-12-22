import { beforeEach, describe, expect, it } from "vitest";
import {
  getEnabledPaymentProviders,
  getPaymentProvider,
  providers,
  registerPaymentProvider,
  resetPaymentProviders,
} from "./registry";
import type { PaymentProvider } from "./types";

function makeProvider(
  overrides: Partial<PaymentProvider> = {}
): PaymentProvider {
  return {
    id: "test",
    label: "Test",
    description: "A test rail",
    mode: "automatic",
    enabled: () => true,
    start: async () => ({ kind: "error", message: "unused" }),
    ...overrides,
  };
}

beforeEach(() => {
  resetPaymentProviders();
});

describe("payment provider registry", () => {
  it("returns undefined for an unknown or empty id", () => {
    expect(getPaymentProvider("missing")).toBeUndefined();
    expect(getPaymentProvider(null)).toBeUndefined();
    expect(getPaymentProvider("")).toBeUndefined();
  });

  it("resolves a registered provider by id", () => {
    const provider = makeProvider({ id: "stripe" });
    registerPaymentProvider(provider);
    expect(getPaymentProvider("stripe")).toBe(provider);
  });

  it("filters to enabled providers", () => {
    registerPaymentProvider(makeProvider({ id: "on", enabled: () => true }));
    registerPaymentProvider(makeProvider({ id: "off", enabled: () => false }));

    expect(getEnabledPaymentProviders().map((provider) => provider.id)).toEqual(
      ["on"]
    );
  });

  it("rejects a duplicate registration", () => {
    registerPaymentProvider(makeProvider({ id: "stripe" }));
    expect(() =>
      registerPaymentProvider(makeProvider({ id: "stripe" }))
    ).toThrow(/already registered/);
  });

  it("exposes the full providers record", () => {
    registerPaymentProvider(makeProvider({ id: "stripe" }));
    expect(providers.has("stripe")).toBe(true);
  });
});
