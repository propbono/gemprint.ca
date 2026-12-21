import { describe, expect, it } from "vitest";
import {
  DEFAULT_RATE_LIMIT_MAX,
  DEFAULT_RATE_LIMIT_WINDOW_MS,
  UNKNOWN_CLIENT_IP,
  createRateLimiter,
  extractClientIp,
  resolveRateLimitConfig,
} from "./rate-limit";

describe("extractClientIp", () => {
  it("prefers the first hop of x-vercel-forwarded-for over other headers", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "203.0.113.7, 10.0.0.1",
      "x-real-ip": "198.51.100.9",
      "x-forwarded-for": "203.0.113.99, 10.0.0.2",
    });
    expect(extractClientIp(headers)).toBe("203.0.113.7");
  });

  it("does not choose the last (edge) hop of x-vercel-forwarded-for", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "203.0.113.7, 10.0.0.1",
    });
    expect(extractClientIp(headers)).toBe("203.0.113.7");
  });

  it("falls back to the first hop of x-forwarded-for when x-vercel-forwarded-for is absent", () => {
    const headers = new Headers({
      "x-real-ip": "198.51.100.9",
      "x-forwarded-for": "203.0.113.7, 10.0.0.1",
    });
    expect(extractClientIp(headers)).toBe("203.0.113.7");
  });

  it("falls back to x-real-ip when both forwarded headers are absent", () => {
    const headers = new Headers({ "x-real-ip": "198.51.100.9" });
    expect(extractClientIp(headers)).toBe("198.51.100.9");
  });

  it("walks to the next valid hop when the leftmost hop is malformed", () => {
    const headers = new Headers({
      "x-forwarded-for": "deadbeef, 203.0.113.7, 10.0.0.1",
    });
    expect(extractClientIp(headers)).toBe("203.0.113.7");
  });

  it("keeps IPv6 addresses intact", () => {
    const headers = new Headers({ "x-real-ip": "2001:db8::1" });
    expect(extractClientIp(headers)).toBe("2001:db8::1");
  });

  it("falls back to the next trusted header when a higher-priority one is malformed", () => {
    const headers = new Headers({
      "x-vercel-forwarded-for": "not an ip",
      "x-real-ip": "172.16.0.5",
    });
    expect(extractClientIp(headers)).toBe("172.16.0.5");
  });

  it("ignores malformed or oversized header values", () => {
    const malformed = new Headers({ "x-forwarded-for": "not an ip" });
    expect(extractClientIp(malformed)).toBe(UNKNOWN_CLIENT_IP);

    const oversized = new Headers({ "x-forwarded-for": "1".repeat(200) });
    expect(extractClientIp(oversized)).toBe(UNKNOWN_CLIENT_IP);
  });

  it("treats non-IP junk like deadbeef as the unknown bucket", () => {
    expect(
      extractClientIp(new Headers({ "x-forwarded-for": "deadbeef" }))
    ).toBe(UNKNOWN_CLIENT_IP);
    expect(extractClientIp(new Headers({ "x-real-ip": "1" }))).toBe(
      UNKNOWN_CLIENT_IP
    );
    expect(
      extractClientIp(new Headers({ "x-vercel-forwarded-for": "deadbeef" }))
    ).toBe(UNKNOWN_CLIENT_IP);
  });

  it("returns the shared unknown bucket when no header is present", () => {
    expect(extractClientIp(new Headers())).toBe(UNKNOWN_CLIENT_IP);
  });
});

describe("resolveRateLimitConfig", () => {
  it("defaults to 60 requests per minute", () => {
    expect(resolveRateLimitConfig({})).toEqual({
      limit: DEFAULT_RATE_LIMIT_MAX,
      windowMs: DEFAULT_RATE_LIMIT_WINDOW_MS,
    });
  });

  it("reads optional env overrides", () => {
    expect(
      resolveRateLimitConfig({
        STOREFRONT_PRICE_RATE_LIMIT_MAX: "10",
        STOREFRONT_PRICE_RATE_LIMIT_WINDOW_MS: "30000",
      })
    ).toEqual({ limit: 10, windowMs: 30_000 });
  });

  it("falls back to defaults for invalid env values", () => {
    expect(
      resolveRateLimitConfig({
        STOREFRONT_PRICE_RATE_LIMIT_MAX: "0",
        STOREFRONT_PRICE_RATE_LIMIT_WINDOW_MS: "abc",
      })
    ).toEqual({
      limit: DEFAULT_RATE_LIMIT_MAX,
      windowMs: DEFAULT_RATE_LIMIT_WINDOW_MS,
    });
  });
});

describe("createRateLimiter", () => {
  it("allows requests up to the limit and rejects the next one", () => {
    const limiter = createRateLimiter({ limit: 3, windowMs: 60_000 });
    expect(limiter.check("ip", 0).allowed).toBe(true);
    expect(limiter.check("ip", 0).allowed).toBe(true);
    const third = limiter.check("ip", 0);
    expect(third.allowed).toBe(true);
    expect(third.remaining).toBe(0);

    const rejected = limiter.check("ip", 1_000);
    expect(rejected.allowed).toBe(false);
    expect(rejected.remaining).toBe(0);
  });

  it("returns Retry-After seconds until the window resets", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    limiter.check("ip", 0);
    const rejected = limiter.check("ip", 15_500);
    expect(rejected.allowed).toBe(false);
    // Window started at 0, resets at 60_000 -> 44.5s left -> 45s.
    expect(rejected.retryAfterSeconds).toBe(45);

    const atReset = limiter.check("ip", 60_000);
    expect(atReset.allowed).toBe(true);
    expect(atReset.retryAfterSeconds).toBe(0);
  });

  it("keeps throttled requests from extending the window", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    limiter.check("ip", 0);
    const first = limiter.check("ip", 10_000);
    const second = limiter.check("ip", 20_000);
    expect(first.retryAfterSeconds).toBe(50);
    expect(second.retryAfterSeconds).toBe(40);
    expect(second.resetAt).toBe(60_000);
  });

  it("tracks clients independently", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    expect(limiter.check("a", 0).allowed).toBe(true);
    expect(limiter.check("a", 0).allowed).toBe(false);
    expect(limiter.check("b", 0).allowed).toBe(true);
  });

  it("refills on the next window after reset", () => {
    const limiter = createRateLimiter({ limit: 2, windowMs: 1_000 });
    limiter.check("ip", 0);
    limiter.check("ip", 0);
    expect(limiter.check("ip", 500).allowed).toBe(false);
    expect(limiter.check("ip", 1_000).allowed).toBe(true);
    expect(limiter.check("ip", 1_000).allowed).toBe(true);
    expect(limiter.check("ip", 1_000).allowed).toBe(false);
  });

  it("bounds the number of tracked clients", () => {
    const limiter = createRateLimiter({
      limit: 5,
      windowMs: 60_000,
      maxKeys: 3,
    });
    limiter.check("a", 0);
    limiter.check("b", 0);
    limiter.check("c", 0);
    limiter.check("d", 0);
    expect(limiter.size()).toBe(3);
    // "a" was the oldest and got evicted, so it starts fresh.
    expect(limiter.check("a", 1).remaining).toBe(4);
  });

  it("prunes expired clients before evicting live ones", () => {
    const limiter = createRateLimiter({
      limit: 5,
      windowMs: 1_000,
      maxKeys: 2,
    });
    limiter.check("a", 0);
    limiter.check("b", 0);
    // Both "a" and "b" are expired; a new client must not evict anything live.
    limiter.check("c", 5_000);
    expect(limiter.size()).toBe(1);
  });

  it("reset() clears all windows", () => {
    const limiter = createRateLimiter({ limit: 1, windowMs: 60_000 });
    limiter.check("ip", 0);
    expect(limiter.check("ip", 0).allowed).toBe(false);
    limiter.reset();
    expect(limiter.check("ip", 0).allowed).toBe(true);
  });
});
