// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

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

import { authenticateOperator } from "./payload-data";

const OPERATOR = { id: 1, collection: "users" };
const CUSTOMER = { id: 2, collection: "customers" };

let auth: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  auth = vi.fn(async ({ headers }: { headers: Headers }) => {
    const jwt = headers.get("Authorization")?.replace(/^JWT /, "");
    if (jwt === "operator-token") return { user: OPERATOR };
    if (jwt === "customer-token") return { user: CUSTOMER };
    return { user: null };
  });
  mocks.getPayload.mockResolvedValue({
    config: { cookiePrefix: "payload" },
    auth,
  });
});

describe("authenticateOperator (cookie / header JWT auth)", () => {
  it("accepts an operator payload-token cookie on a plain navigation (no Origin, no Sec-Fetch)", async () => {
    const headers = new Headers({ cookie: "payload-token=operator-token" });

    await expect(authenticateOperator(headers)).resolves.toBe(true);
    expect(auth).toHaveBeenCalledTimes(1);
    expect(auth.mock.calls[0][0].headers.get("Authorization")).toBe(
      "JWT operator-token"
    );
  });

  it("accepts an operator cookie even when Origin does not match the csrf allowlist", async () => {
    const headers = new Headers({
      cookie: "other=1; payload-token=operator-token; more=2",
      origin: "https://preview.gemprint.ca",
      "sec-fetch-site": "cross-site",
    });

    await expect(authenticateOperator(headers)).resolves.toBe(true);
  });

  it("rejects a customer token in the cookie", async () => {
    const headers = new Headers({ cookie: "payload-token=customer-token" });

    await expect(authenticateOperator(headers)).resolves.toBe(false);
  });

  it("rejects a missing session", async () => {
    await expect(authenticateOperator(new Headers())).resolves.toBe(false);
    expect(auth).not.toHaveBeenCalled();
  });

  it("rejects an invalid token", async () => {
    const headers = new Headers({ cookie: "payload-token=garbage" });

    await expect(authenticateOperator(headers)).resolves.toBe(false);
  });

  it("still accepts an explicit Bearer / JWT Authorization header", async () => {
    await expect(
      authenticateOperator(
        new Headers({ authorization: "Bearer operator-token" })
      )
    ).resolves.toBe(true);
    await expect(
      authenticateOperator(new Headers({ authorization: "JWT operator-token" }))
    ).resolves.toBe(true);
  });

  it("rejects an invalid Authorization header but falls back to a valid cookie", async () => {
    const headers = new Headers({
      authorization: "Bearer garbage",
      cookie: "payload-token=operator-token",
    });

    await expect(authenticateOperator(headers)).resolves.toBe(true);
  });

  it("fails closed when Payload is unavailable", async () => {
    mocks.getPayload.mockRejectedValue(new Error("db down"));

    await expect(
      authenticateOperator(
        new Headers({ cookie: "payload-token=operator-token" })
      )
    ).resolves.toBe(false);
  });
});
