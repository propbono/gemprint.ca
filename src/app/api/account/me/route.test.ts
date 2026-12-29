import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentCustomer: vi.fn(),
}));

vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
}));

import { GET } from "./route";

describe("GET /api/account/me", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the signed-in customer's header summary with no-store caching", async () => {
    mocks.getCurrentCustomer.mockResolvedValue({
      id: 10,
      name: "Jane Doe",
      email: "jane@example.com",
    });

    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({
      account: {
        signedIn: true,
        name: "Jane Doe",
        email: "jane@example.com",
      },
    });
  });

  it("falls back to the email as the display name", async () => {
    mocks.getCurrentCustomer.mockResolvedValue({
      id: 11,
      name: null,
      email: "no-name@example.com",
    });

    const response = await GET();

    await expect(response.json()).resolves.toEqual({
      account: {
        signedIn: true,
        name: "no-name@example.com",
        email: "no-name@example.com",
      },
    });
  });

  it("returns a null account when signed out", async () => {
    mocks.getCurrentCustomer.mockResolvedValue(null);

    const response = await GET();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ account: null });
  });
});
