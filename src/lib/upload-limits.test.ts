import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_UPLOAD_FINALIZE_RATE_LIMIT_MAX,
  DEFAULT_UPLOAD_INIT_RATE_LIMIT_MAX,
  checkPendingUpload,
  checkUploadFinalizeRateLimit,
  checkUploadInitRateLimit,
  releasePendingUpload,
  reservePendingUpload,
  resetUploadLimits,
  resolvePendingUploadConfig,
  resolveUploadFinalizeRateLimitConfig,
  resolveUploadInitRateLimitConfig,
} from "./upload-limits";

afterEach(() => {
  process.env.STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX = undefined;
  process.env.STOREFRONT_UPLOAD_INIT_RATE_LIMIT_WINDOW_MS = undefined;
  process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX = undefined;
  process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_WINDOW_MS = undefined;
  process.env.STOREFRONT_UPLOAD_PENDING_MAX = undefined;
  process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = undefined;
  resetUploadLimits();
});

describe("upload rate limit config", () => {
  it("defaults init to 20/hour and finalize to 40/hour", () => {
    expect(resolveUploadInitRateLimitConfig({})).toEqual({
      limit: DEFAULT_UPLOAD_INIT_RATE_LIMIT_MAX,
      windowMs: 60 * 60 * 1000,
    });
    expect(resolveUploadFinalizeRateLimitConfig({})).toEqual({
      limit: DEFAULT_UPLOAD_FINALIZE_RATE_LIMIT_MAX,
      windowMs: 60 * 60 * 1000,
    });
  });

  it("accepts env overrides and ignores invalid values", () => {
    expect(
      resolveUploadInitRateLimitConfig({
        STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX: "3",
        STOREFRONT_UPLOAD_INIT_RATE_LIMIT_WINDOW_MS: "1000",
      })
    ).toEqual({ limit: 3, windowMs: 1000 });
    expect(
      resolveUploadInitRateLimitConfig({
        STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX: "nope",
      })
    ).toEqual({
      limit: DEFAULT_UPLOAD_INIT_RATE_LIMIT_MAX,
      windowMs: 60 * 60 * 1000,
    });
    expect(
      resolvePendingUploadConfig({
        STOREFRONT_UPLOAD_PENDING_MAX: "2",
        STOREFRONT_UPLOAD_PENDING_TTL_MS: "5000",
      })
    ).toEqual({ max: 2, ttlMs: 5000 });
    expect(
      resolvePendingUploadConfig({ STOREFRONT_UPLOAD_PENDING_MAX: "0" })
    ).toEqual({
      max: 10,
      ttlMs: 15 * 60 * 1000,
    });
  });
});

describe("upload rate limiters", () => {
  it("allows up to the init limit then rejects with a retry-after", () => {
    process.env.STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX = "2";
    expect(checkUploadInitRateLimit("1.2.3.4", 0).allowed).toBe(true);
    expect(checkUploadInitRateLimit("1.2.3.4", 0).allowed).toBe(true);
    const blocked = checkUploadInitRateLimit("1.2.3.4", 0);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    // A different client IP is unaffected.
    expect(checkUploadInitRateLimit("5.6.7.8", 0).allowed).toBe(true);
  });

  it("tracks init and finalize limiters independently", () => {
    process.env.STOREFRONT_UPLOAD_INIT_RATE_LIMIT_MAX = "1";
    process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX = "1";
    expect(checkUploadInitRateLimit("1.2.3.4", 0).allowed).toBe(true);
    expect(checkUploadInitRateLimit("1.2.3.4", 0).allowed).toBe(false);
    expect(checkUploadFinalizeRateLimit("1.2.3.4", 0).allowed).toBe(true);
    expect(checkUploadFinalizeRateLimit("1.2.3.4", 0).allowed).toBe(false);
  });

  it("rebuilds the limiter when the configured limit changes", () => {
    process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX = "1";
    expect(checkUploadFinalizeRateLimit("ip", 0).allowed).toBe(true);
    process.env.STOREFRONT_UPLOAD_FINALIZE_RATE_LIMIT_MAX = "5";
    expect(checkUploadFinalizeRateLimit("ip", 0).remaining).toBe(4);
  });
});

describe("pending upload quota", () => {
  it("rejects once a client has too many unfinalized uploads", () => {
    process.env.STOREFRONT_UPLOAD_PENDING_MAX = "2";
    expect(reservePendingUpload("ip-a", "k1", 0).allowed).toBe(true);
    expect(reservePendingUpload("ip-a", "k2", 0).allowed).toBe(true);
    const blocked = reservePendingUpload("ip-a", "k3", 0);
    expect(blocked.allowed).toBe(false);
    if (!blocked.allowed) {
      expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    }
    // Another IP has its own quota.
    expect(reservePendingUpload("ip-b", "k4", 0).allowed).toBe(true);
  });

  it("frees a slot when the upload is finalized", () => {
    process.env.STOREFRONT_UPLOAD_PENDING_MAX = "1";
    expect(reservePendingUpload("ip-a", "k1", 0).allowed).toBe(true);
    expect(reservePendingUpload("ip-a", "k2", 0).allowed).toBe(false);
    releasePendingUpload("k1");
    expect(reservePendingUpload("ip-a", "k2", 0).allowed).toBe(true);
  });

  it("expires reservations after the pending TTL", () => {
    process.env.STOREFRONT_UPLOAD_PENDING_MAX = "1";
    process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = "60000";
    expect(reservePendingUpload("ip-a", "k1", 0).allowed).toBe(true);
    expect(reservePendingUpload("ip-a", "k2", 30_000).allowed).toBe(false);
    expect(reservePendingUpload("ip-a", "k2", 60_001).allowed).toBe(true);
  });

  it("reports reservation state and drops expired entries", () => {
    process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = "60000";
    expect(reservePendingUpload("ip-a", "k1", 0).allowed).toBe(true);
    expect(checkPendingUpload("k1", 0)).toBe("active");
    expect(checkPendingUpload("k1", 59_999)).toBe("active");
    expect(checkPendingUpload("k1", 60_000)).toBe("expired");
    expect(checkPendingUpload("k1", 60_000)).toBe("unknown");
    expect(checkPendingUpload("never-reserved", 0)).toBe("unknown");
  });

  it("deletes the stored object when an expired reservation is pruned", () => {
    process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = "60000";
    const deleted: string[] = [];
    const deleter = (key: string) => deleted.push(key);
    expect(reservePendingUpload("ip-a", "k1", 0, deleter).allowed).toBe(true);
    expect(deleted).toEqual([]);
    expect(reservePendingUpload("ip-a", "k2", 60_001, deleter).allowed).toBe(
      true
    );
    expect(deleted).toEqual(["k1"]);
  });

  it("tolerates a throwing deleter without breaking quota accounting", () => {
    process.env.STOREFRONT_UPLOAD_PENDING_TTL_MS = "60000";
    const deleter = vi.fn(() => {
      throw new Error("boom");
    });
    expect(reservePendingUpload("ip-a", "k1", 0, deleter).allowed).toBe(true);
    expect(reservePendingUpload("ip-a", "k2", 60_001, deleter).allowed).toBe(
      true
    );
  });
});
