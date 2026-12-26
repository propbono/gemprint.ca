import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentCustomer: vi.fn(),
  getMyOrder: vi.fn(),
  getPayload: vi.fn(),
}));

vi.mock("payload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("payload")>();
  return { ...actual, getPayload: mocks.getPayload };
});
vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
  getMyOrder: mocks.getMyOrder,
}));

import {
  getPaymentProvider,
  registerPaymentProvider,
} from "@/lib/payments/registry";
import type { PaymentProvider } from "@/lib/payments/types";
import { startPayment } from "./payment";

const ORIGIN_PROVIDER_ID = "origin-test";

function fakeOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    orderNumber: "GEM-1537",
    paymentStatus: "unpaid",
    paymentProvider: null,
    totals: { subtotal: 100, tax: 13, shipping: 0, total: 113 },
    items: [],
    ...overrides,
  };
}

let capturedOrigin: string | undefined;

beforeEach(() => {
  vi.clearAllMocks();
  capturedOrigin = undefined;
  mocks.getCurrentCustomer.mockResolvedValue({
    id: 10,
    name: "Jane Doe",
    email: "jane@example.com",
  });
  mocks.getMyOrder.mockResolvedValue(fakeOrder());
  mocks.getPayload.mockResolvedValue({ update: vi.fn() });
  if (!getPaymentProvider(ORIGIN_PROVIDER_ID)) {
    const provider: PaymentProvider = {
      id: ORIGIN_PROVIDER_ID,
      label: "Origin test",
      description: "Test rail",
      mode: "automatic",
      enabled: () => true,
      start: async (_order, ctx) => {
        capturedOrigin = ctx.requestOrigin;
        return {
          kind: "redirect",
          url: "https://pay.example/approve",
          reference: "r1",
        };
      },
    };
    registerPaymentProvider(provider);
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("startPayment request origin", () => {
  it("passes the Preview branch origin on a Vercel Preview deployment", async () => {
    vi.stubEnv("VERCEL_ENV", "preview");
    vi.stubEnv("VERCEL_BRANCH_URL", "gemprint-git-paypal.vercel.app");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://gemprint.ca");

    const result = await startPayment({
      orderId: 7,
      providerId: ORIGIN_PROVIDER_ID,
    });

    expect(result).toEqual({
      ok: true,
      redirectTo: "https://pay.example/approve",
    });
    expect(capturedOrigin).toBe("https://gemprint-git-paypal.vercel.app");
  });

  it("passes the canonical Production origin on Vercel Production", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("VERCEL_BRANCH_URL", "gemprint-git-paypal.vercel.app");
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "https://gemprint.ca");

    await startPayment({ orderId: 7, providerId: ORIGIN_PROVIDER_ID });

    expect(capturedOrigin).toBe("https://gemprint.ca");
  });

  it("falls back to NEXT_PUBLIC_BASE_URL locally", async () => {
    vi.stubEnv("NEXT_PUBLIC_BASE_URL", "http://localhost:3000");
    vi.stubEnv("VERCEL_ENV", "");

    await startPayment({ orderId: 7, providerId: ORIGIN_PROVIDER_ID });

    expect(capturedOrigin).toBe("http://localhost:3000");
  });
});
