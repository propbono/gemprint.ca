// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  logger,
  resolveLogThreshold,
  sanitizeLogText,
  summarizeError,
} from "./logger";

let debugSpy: ReturnType<typeof vi.spyOn>;
let infoSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;
let errorSpy: ReturnType<typeof vi.spyOn>;

function lastLine(spy: ReturnType<typeof vi.spyOn>): Record<string, unknown> {
  const call = spy.mock.calls.at(-1);
  const line = call?.[0];
  expect(typeof line).toBe("string");
  return JSON.parse(line as string) as Record<string, unknown>;
}

beforeEach(() => {
  vi.stubEnv("LOG_LEVEL", "debug");
  debugSpy = vi.spyOn(console, "debug").mockImplementation(() => {});
  infoSpy = vi.spyOn(console, "info").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("logger level filtering", () => {
  it("logs every level at LOG_LEVEL=debug", () => {
    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");
    expect(debugSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("suppresses below-threshold levels", () => {
    vi.stubEnv("LOG_LEVEL", "warn");
    logger.debug("d");
    logger.info("i");
    logger.warn("w");
    logger.error("e");
    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("defaults to info when LOG_LEVEL is unset or unrecognized", () => {
    vi.stubEnv("LOG_LEVEL", "");
    expect(resolveLogThreshold()).toBe(resolveLogThreshold());
    logger.debug("d");
    logger.info("i");
    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledTimes(1);

    vi.stubEnv("LOG_LEVEL", "nonsense");
    logger.debug("d");
    logger.info("i");
    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).toHaveBeenCalledTimes(2);
  });

  it("logs nothing at LOG_LEVEL=silent", () => {
    vi.stubEnv("LOG_LEVEL", "silent");
    logger.error("e");
    expect(errorSpy).not.toHaveBeenCalled();
  });
});

describe("logger safe serialization", () => {
  it("writes one structured JSON line per event", () => {
    logger.warn("payload read failed", {
      operation: "getActiveProductBySlug",
      collection: "products",
      slug: "business-cards",
      id: 42,
      count: 3,
    });

    expect(warnSpy).toHaveBeenCalledTimes(1);
    const entry = lastLine(warnSpy);
    expect(entry.level).toBe("warn");
    expect(entry.msg).toBe("payload read failed");
    expect(entry.operation).toBe("getActiveProductBySlug");
    expect(entry.collection).toBe("products");
    expect(entry.slug).toBe("business-cards");
    expect(entry.id).toBe(42);
    expect(entry.count).toBe(3);
    expect(typeof entry.time).toBe("string");
    expect(Number.isNaN(Date.parse(entry.time as string))).toBe(false);
  });

  it("drops non-allowlisted context keys and unsafe value types", () => {
    logger.info("payload read failed", {
      operation: "getActiveProductBySlug",
      slug: "business-cards",
      password: "hunter2",
      token: "secret-token-value",
      email: "amina@harbourline.example",
      authorization: "Bearer super-secret",
      env: { DATABASE_URI: "postgres://user:pass@db.internal/gemprint" },
      address: { line1: "1 Main St" },
      nested: { raw: "object" },
      callback: () => "nope",
    });

    const line = infoSpy.mock.calls.at(-1)?.[0] as string;
    const entry = JSON.parse(line) as Record<string, unknown>;
    expect(entry.operation).toBe("getActiveProductBySlug");
    expect(entry.slug).toBe("business-cards");
    for (const dropped of [
      "password",
      "token",
      "email",
      "authorization",
      "env",
      "address",
      "nested",
      "callback",
    ]) {
      expect(entry).not.toHaveProperty(dropped);
    }
    expect(line).not.toContain("hunter2");
    expect(line).not.toContain("secret-token-value");
    expect(line).not.toContain("amina@harbourline.example");
    expect(line).not.toContain("postgres://");
    expect(line).not.toContain("1 Main St");
  });

  it("redacts secrets and PII in the message and context values", () => {
    logger.error(
      "db failed at https://db.internal/x?token=abc for amina@harbourline.example",
      {
        operation: "getActiveProductBySlug",
        slug: "https://gemprint.ca/p/business-cards?key=rs_1234567890abcdef",
      },
      new Error(
        "connect failed postgres://user:pass@db.internal/gemprint Bearer abc.def.ghi key re_ABC123456789 card 4111 1111 1111 1111 mail amina@harbourline.example"
      )
    );

    const line = errorSpy.mock.calls.at(-1)?.[0] as string;
    const entry = JSON.parse(line) as Record<string, unknown>;
    for (const secret of [
      "token=abc",
      "amina@harbourline.example",
      "https://db.internal",
      "https://gemprint.ca",
      "rs_1234567890abcdef",
      "postgres://user:pass@db.internal",
      "Bearer abc.def.ghi",
      "re_ABC123456789",
      "4111 1111 1111 1111",
    ]) {
      expect(line).not.toContain(secret);
    }
    expect(entry.msg).toContain("[url]");
    expect(entry.msg).toContain("[email]");
    expect(entry.slug).toContain("[url]");
    const err = entry.err as { name: string; message: string };
    expect(err.name).toBe("Error");
    expect(err.message).toContain("Bearer [redacted]");
    expect(err.message).toContain("[redacted]");
  });
});

describe("sanitizeLogText", () => {
  it("collapses whitespace and truncates long text", () => {
    expect(sanitizeLogText("a\n\n  b\tc")).toBe("a b c");
    const long = sanitizeLogText("ab ".repeat(100), 10);
    expect(long).toBe("ab ab ab a…");
  });

  it("handles non-string input without throwing", () => {
    expect(sanitizeLogText(undefined as unknown as string)).toBe("");
  });
});

describe("summarizeError", () => {
  it("keeps only sanitized name and message", () => {
    const error = new Error("boom at https://db.internal/secret");
    error.name = "DatabaseError";
    const summary = summarizeError(error);
    expect(summary).toEqual({
      name: "DatabaseError",
      message: "boom at [url]",
    });
    expect(summary).not.toHaveProperty("stack");
  });

  it("reads name/message/code from plain objects only", () => {
    expect(
      summarizeError({
        name: "PgError",
        message: "connection refused",
        sql: "select secret",
      })
    ).toEqual({ name: "PgError", message: "connection refused" });
    expect(
      summarizeError({ code: "ECONNREFUSED", token: "re_secret_token" })
    ).toEqual({
      name: "Error",
      message: "code ECONNREFUSED",
    });
  });

  it("handles strings, null and primitives", () => {
    expect(summarizeError("plain failure")).toEqual({
      name: "Error",
      message: "plain failure",
    });
    expect(summarizeError(null)).toEqual({
      name: "Error",
      message: "(non-error value)",
    });
    expect(summarizeError(42)).toEqual({
      name: "Error",
      message: "(non-error value)",
    });
  });
});

describe("logger never throws", () => {
  it("swallows errors thrown by the console sink", () => {
    errorSpy.mockImplementation(() => {
      throw new Error("sink is broken");
    });
    warnSpy.mockImplementation(() => {
      throw new Error("sink is broken");
    });
    debugSpy.mockImplementation(() => {
      throw new Error("sink is broken");
    });

    expect(() =>
      logger.error(
        "payload read failed",
        { operation: "getActiveProductBySlug", collection: "products" },
        new Error("db down")
      )
    ).not.toThrow();
    expect(() => logger.warn("w")).not.toThrow();
    expect(() => logger.debug("d")).not.toThrow();
  });

  it("swallows errors from unstringifiable input", () => {
    const circular: Record<string, unknown> = { operation: "op" };
    circular.self = circular;
    expect(() => logger.info("message", circular)).not.toThrow();
    expect(() =>
      logger.error(
        "message",
        { operation: "op" as unknown as string },
        circular
      )
    ).not.toThrow();
  });
});
