import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SESSION_KEY, SESSION_TTL_MS } from "./attribution";

const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  init: vi.fn(),
}));

vi.mock("posthog-js", () => ({
  default: { capture: mocks.capture, init: mocks.init },
}));

import { captureEvent } from "./capture";

describe("captureEvent", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.capture.mockReset();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("no-ops without the PostHog key and never throws", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    expect(() =>
      captureEvent("price_quoted", { product_id: 1, price: 19 })
    ).not.toThrow();
    await Promise.resolve();
    expect(mocks.capture).not.toHaveBeenCalled();
  });

  it("attaches the stored attribution to the event properties", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        v: { utm_source: "instagram", utm_campaign: "launch" },
        exp: Date.now() + SESSION_TTL_MS,
      })
    );

    captureEvent("add_to_cart", { product_id: 1, quantity: 250 });

    await vi.waitFor(() =>
      expect(mocks.capture).toHaveBeenCalledWith("add_to_cart", {
        utm_source: "instagram",
        utm_campaign: "launch",
        product_id: 1,
        quantity: 250,
      })
    );
    // The lazy client is initialised exactly once for all captured events.
    expect(mocks.init).toHaveBeenCalledTimes(1);
  });

  it("captures with only event properties when no attribution was stored", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");

    captureEvent("cart_viewed", { line_count: 1, subtotal: 19 });

    await vi.waitFor(() =>
      expect(mocks.capture).toHaveBeenCalledWith("cart_viewed", {
        line_count: 1,
        subtotal: 19,
      })
    );
  });

  it("swallows PostHog errors", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    mocks.capture.mockImplementation(() => {
      throw new Error("posthog exploded");
    });

    expect(() => captureEvent("checkout_started", {})).not.toThrow();
    await vi.waitFor(() => expect(mocks.capture).toHaveBeenCalled());
  });
});
