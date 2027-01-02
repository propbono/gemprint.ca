// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getPayload: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});

vi.mock("../../payload.config", () => ({ default: {} }));

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();
  return { ...actual, cache: (fn: (...args: never[]) => unknown) => fn };
});

import {
  createPrintFileRecord,
  getActiveCategories,
  getActiveProductBySlug,
  getActiveProducts,
  getExistingPrintFileKeys,
  getPricing,
  getProductPriceRows,
} from "./payload-data";

let errorSpy: ReturnType<typeof vi.spyOn>;

function loggedError(): Record<string, unknown> {
  const call = errorSpy.mock.calls.at(-1);
  const line = call?.[0];
  expect(typeof line).toBe("string");
  return JSON.parse(line as string) as Record<string, unknown>;
}

beforeEach(() => {
  vi.stubEnv("LOG_LEVEL", "debug");
  vi.clearAllMocks();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("payload-data fail-open logging", () => {
  it("logs and still returns null when a product slug read fails", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => {
        throw new Error(
          "connection terminated unexpectedly for amina@harbourline.example"
        );
      }),
    });

    await expect(getActiveProductBySlug("business-cards")).resolves.toBeNull();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const entry = loggedError();
    expect(entry.level).toBe("error");
    expect(entry.msg).toBe("payload read failed");
    expect(entry.operation).toBe("getActiveProductBySlug");
    expect(entry.collection).toBe("products");
    expect(entry.slug).toBe("business-cards");
    const err = entry.err as { name: string; message: string };
    expect(err.name).toBe("Error");
    expect(err.message).toContain("connection terminated unexpectedly");
    expect(err.message).toContain("[email]");
    expect(JSON.stringify(entry)).not.toContain("amina@harbourline.example");
  });

  it("logs and still returns [] when the payload client cannot initialise", async () => {
    mocks.getPayload.mockRejectedValue(
      new Error(
        "missing DATABASE_URI postgres://user:pass@db.internal/gemprint"
      )
    );

    await expect(getActiveCategories()).resolves.toEqual([]);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const entry = loggedError();
    expect(entry.operation).toBe("getActiveCategories");
    expect(entry.collection).toBe("product-categories");
    const err = entry.err as { message: string };
    expect(err.message).toContain("[url]");
    expect(err.message).not.toContain("user:pass");
  });

  it("logs and still returns [] when the quote price rows read fails", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => {
        throw new Error('relation "product_prices" does not exist');
      }),
    });

    await expect(getProductPriceRows(7)).resolves.toEqual([]);

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const entry = loggedError();
    expect(entry.operation).toBe("getProductPriceRows");
    expect(entry.collection).toBe("product-prices");
    expect(entry.productId).toBe(7);
  });

  it("propagates a quote price rows read failure when requested", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => {
        throw new Error('relation "product_prices" does not exist');
      }),
    });

    await expect(getProductPriceRows(7, true)).rejects.toThrow(
      'relation "product_prices" does not exist'
    );

    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(loggedError().operation).toBe("getProductPriceRows");
  });

  it("logs and still returns null when the print-file existence check fails", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => {
        throw new Error("timeout");
      }),
    });

    await expect(
      getExistingPrintFileKeys(["a.pdf", "b.pdf"])
    ).resolves.toBeNull();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const entry = loggedError();
    expect(entry.operation).toBe("getExistingPrintFileKeys");
    expect(entry.collection).toBe("print-files");
    expect(entry.count).toBe(2);
  });

  it("logs and still returns null when the print-file create fails", async () => {
    mocks.getPayload.mockResolvedValue({
      create: vi.fn(async () => {
        throw new Error("duplicate key value violates unique constraint");
      }),
    });

    await expect(
      createPrintFileRecord({
        key: "uploads/abc.pdf",
        displayName: "cards.pdf",
        size: 1024,
        provider: "s3",
        claimToken: "claim-token-secret-value",
      })
    ).resolves.toBeNull();

    expect(errorSpy).toHaveBeenCalledTimes(1);
    const entry = loggedError();
    expect(entry.msg).toBe("payload write failed");
    expect(entry.operation).toBe("createPrintFileRecord");
    expect(entry.collection).toBe("print-files");
    expect(JSON.stringify(entry)).not.toContain("claim-token-secret-value");
  });

  it("does not log expected empty results or successful reads", async () => {
    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => ({ docs: [] })),
    });
    await expect(getActiveProductBySlug("nope")).resolves.toBeNull();
    await expect(getActiveCategories()).resolves.toEqual([]);

    mocks.getPayload.mockResolvedValue({
      find: vi.fn(async () => ({
        docs: [{ id: 1, slug: "business-cards", active: true }],
      })),
    });
    await expect(getActiveProductBySlug("business-cards")).resolves.toEqual({
      id: 1,
      slug: "business-cards",
      active: true,
    });

    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe("payload-data strict catalogue reads (cached storefront pages)", () => {
  function failingPayload() {
    return {
      find: vi.fn(async () => {
        throw new Error("connection terminated unexpectedly");
      }),
      findGlobal: vi.fn(async () => {
        throw new Error("connection terminated unexpectedly");
      }),
    };
  }

  it("rethrows when the database is configured so ISR keeps the previous render", async () => {
    vi.stubEnv("DATABASE_URI", "postgres://user@db.example/gemprint");
    mocks.getPayload.mockResolvedValue(failingPayload());

    await expect(getActiveCategories(true)).rejects.toThrow(
      "connection terminated unexpectedly"
    );
    await expect(getActiveProducts(true)).rejects.toThrow(
      "connection terminated unexpectedly"
    );
    await expect(getPricing(true)).rejects.toThrow(
      "connection terminated unexpectedly"
    );
    await expect(
      getActiveProductBySlug("business-cards", true)
    ).rejects.toThrow("connection terminated unexpectedly");
  });

  it("still degrades gracefully in strict mode without a configured database (builds/CI)", async () => {
    vi.stubEnv("DATABASE_URI", "");
    mocks.getPayload.mockResolvedValue(failingPayload());

    await expect(getActiveCategories(true)).resolves.toEqual([]);
    await expect(getActiveProducts(true)).resolves.toEqual([]);
    await expect(getPricing(true)).resolves.toBeNull();
    await expect(
      getActiveProductBySlug("business-cards", true)
    ).resolves.toBeNull();
  });

  it("degrades during a production build so a transient database error cannot fail the deploy", async () => {
    vi.stubEnv("DATABASE_URI", "postgres://user@db.example/gemprint");
    vi.stubEnv("NEXT_PHASE", "phase-production-build");
    mocks.getPayload.mockResolvedValue(failingPayload());

    await expect(getActiveCategories(true)).resolves.toEqual([]);
    await expect(getActiveProducts(true)).resolves.toEqual([]);
    await expect(getPricing(true)).resolves.toBeNull();
    await expect(
      getActiveProductBySlug("business-cards", true)
    ).resolves.toBeNull();
  });

  it("degrades with the staging not-configured sentinel so previews still build", async () => {
    vi.stubEnv(
      "DATABASE_URI",
      "postgres://staging-db-not-configured@127.0.0.1:5432/staging"
    );
    mocks.getPayload.mockResolvedValue(failingPayload());

    await expect(getActiveCategories(true)).resolves.toEqual([]);
    await expect(getActiveProducts(true)).resolves.toEqual([]);
    await expect(getPricing(true)).resolves.toBeNull();
    await expect(
      getActiveProductBySlug("business-cards", true)
    ).resolves.toBeNull();
  });
});
