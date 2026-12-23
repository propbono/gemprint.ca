// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  DEFAULT_EMAIL_FROM_ADDRESS,
  DEFAULT_EMAIL_FROM_NAME,
  parseFromAddress,
  payloadEmailConfig,
} from "./email";

describe("parseFromAddress", () => {
  it("parses a Name <address> EMAIL_FROM value", () => {
    expect(parseFromAddress("Gemprint <orders@gemprint.ca>")).toEqual({
      name: "Gemprint",
      address: "orders@gemprint.ca",
    });
  });

  it("parses quoted and extra-whitespace display names", () => {
    expect(
      parseFromAddress('  "Gemprint Orders"  <orders@gemprint.ca> ')
    ).toEqual({
      name: "Gemprint Orders",
      address: "orders@gemprint.ca",
    });
  });

  it("uses the Gemprint name for a bare address", () => {
    expect(parseFromAddress("orders@gemprint.ca")).toEqual({
      name: DEFAULT_EMAIL_FROM_NAME,
      address: "orders@gemprint.ca",
    });
  });

  it("falls back to the Gemprint defaults for missing or malformed values", () => {
    const defaults = {
      name: DEFAULT_EMAIL_FROM_NAME,
      address: DEFAULT_EMAIL_FROM_ADDRESS,
    };
    expect(parseFromAddress(undefined)).toEqual(defaults);
    expect(parseFromAddress(null)).toEqual(defaults);
    expect(parseFromAddress("   ")).toEqual(defaults);
    expect(parseFromAddress("not-an-email")).toEqual(defaults);
    expect(parseFromAddress("Gemprint <not-an-email>")).toEqual(defaults);
    expect(parseFromAddress("<orders@gemprint.ca>")).toEqual(defaults);
  });
});

describe("payloadEmailConfig", () => {
  it("returns null without a RESEND_API_KEY so Payload falls back to console", () => {
    expect(payloadEmailConfig({})).toBeNull();
    expect(payloadEmailConfig({ RESEND_API_KEY: "" })).toBeNull();
    expect(payloadEmailConfig({ RESEND_API_KEY: "   " })).toBeNull();
  });

  it("builds the Resend adapter config from RESEND_API_KEY and EMAIL_FROM", () => {
    expect(
      payloadEmailConfig({
        RESEND_API_KEY: " re_test_key ",
        EMAIL_FROM: "Gemprint <orders@gemprint.ca>",
      })
    ).toEqual({
      apiKey: "re_test_key",
      defaultFromAddress: "orders@gemprint.ca",
      defaultFromName: "Gemprint",
    });
  });

  it("uses the default from address when EMAIL_FROM is missing", () => {
    expect(payloadEmailConfig({ RESEND_API_KEY: "re_test_key" })).toEqual({
      apiKey: "re_test_key",
      defaultFromAddress: DEFAULT_EMAIL_FROM_ADDRESS,
      defaultFromName: DEFAULT_EMAIL_FROM_NAME,
    });
  });
});
