import { describe, expect, it } from "vitest";
import { isEnabledFlag, paymentsGloballyEnabled } from "./flags";

describe("isEnabledFlag", () => {
  it("treats unset and blank as the default (enabled)", () => {
    expect(isEnabledFlag(undefined)).toBe(true);
    expect(isEnabledFlag("")).toBe(true);
    expect(isEnabledFlag("   ")).toBe(true);
  });

  it("treats canonical truthy values as enabled", () => {
    expect(isEnabledFlag("true")).toBe(true);
    expect(isEnabledFlag("1")).toBe(true);
    expect(isEnabledFlag(" TRUE ")).toBe(true);
  });

  it("fails closed on any other explicit non-empty value", () => {
    for (const value of [
      "false",
      "FALSE",
      "0",
      "off",
      "OFF",
      "no",
      "NO",
      "disabled",
      "yes",
      "on",
      "enable",
      "t",
      "2",
      "null",
      "undefined",
    ]) {
      expect(isEnabledFlag(value)).toBe(false);
    }
  });
});

describe("paymentsGloballyEnabled", () => {
  it("enables payments by default and for canonical truthy values", () => {
    expect(paymentsGloballyEnabled({})).toBe(true);
    expect(paymentsGloballyEnabled({ PAYMENTS_ENABLED: "" })).toBe(true);
    expect(paymentsGloballyEnabled({ PAYMENTS_ENABLED: "  " })).toBe(true);
    expect(paymentsGloballyEnabled({ PAYMENTS_ENABLED: "true" })).toBe(true);
    expect(paymentsGloballyEnabled({ PAYMENTS_ENABLED: "1" })).toBe(true);
  });

  it("disables all payments for any other explicit non-empty value", () => {
    for (const value of [
      "false",
      "0",
      "off",
      "no",
      "disabled",
      "yes",
      "typo",
    ]) {
      expect(paymentsGloballyEnabled({ PAYMENTS_ENABLED: value })).toBe(false);
    }
  });
});
