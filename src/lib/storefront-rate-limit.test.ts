import { afterEach, describe, expect, it } from "vitest";
import {
  checkStorefrontPriceRateLimit,
  resetStorefrontPriceRateLimit,
} from "./storefront-rate-limit";

afterEach(() => {
  process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = undefined;
  process.env.STOREFRONT_PRICE_RATE_LIMIT_WINDOW_MS = undefined;
  resetStorefrontPriceRateLimit();
});

describe("checkStorefrontPriceRateLimit", () => {
  it("uses the module-level limiter so counters persist across calls", () => {
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "2";
    expect(checkStorefrontPriceRateLimit("ip", 0).allowed).toBe(true);
    expect(checkStorefrontPriceRateLimit("ip", 0).allowed).toBe(true);
    expect(checkStorefrontPriceRateLimit("ip", 0).allowed).toBe(false);
  });

  it("rebuilds the limiter when the configured limit changes", () => {
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "1";
    expect(checkStorefrontPriceRateLimit("ip", 0).allowed).toBe(true);
    process.env.STOREFRONT_PRICE_RATE_LIMIT_MAX = "5";
    expect(checkStorefrontPriceRateLimit("ip", 0).remaining).toBe(4);
  });
});
