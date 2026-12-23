import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isStorefrontEnabled: vi.fn(),
  getCurrentCustomer: vi.fn(),
  getMyOrders: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/storefront", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storefront")>();
  return { ...actual, isStorefrontEnabled: mocks.isStorefrontEnabled };
});

vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
  getMyOrders: mocks.getMyOrders,
}));

vi.mock("@/actions/account", () => ({
  loginCustomer: vi.fn(),
  logoutCustomer: vi.fn(),
  signupCustomer: vi.fn(),
  requestCustomerPasswordReset: vi.fn(),
  resetCustomerPassword: vi.fn(),
}));

import AccountPage from "@/app/(public)/account/page";

const CUSTOMER = {
  id: 10,
  name: "Jane Doe",
  email: "jane@example.com",
  client: 42,
};

const ORDER = {
  id: 500,
  orderNumber: "GEM-1530",
  jobStatus: "in_production",
  paymentStatus: "paid",
  invoiceStatus: "SENT",
  totals: { total: 123.45 },
  items: [{ id: "item-1" }, { id: "item-2" }],
  wavePdfUrl: "https://wave.example/invoice.pdf",
  createdAt: "2026-12-26T12:00:00.000Z",
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isStorefrontEnabled.mockReturnValue(true);
  mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);
  mocks.getMyOrders.mockResolvedValue([ORDER]);
});

describe("account order list", () => {
  it("links each order to its detail page with an explicit view-details action and keeps the invoice link separate", async () => {
    const element = await AccountPage({
      searchParams: Promise.resolve({}),
    });
    render(element);

    const orderLink = screen.getByRole("link", { name: "GEM-1530" });
    expect(orderLink).toHaveAttribute("href", "/account/orders/GEM-1530");

    const viewDetails = screen.getByRole("link", {
      name: "View details for order GEM-1530",
    });
    expect(viewDetails).toHaveAttribute("href", "/account/orders/GEM-1530");
    expect(viewDetails).toHaveTextContent(/View details\s*→/);
    expect(viewDetails).not.toBe(orderLink);

    const invoice = screen.getByRole("link", {
      name: "Download invoice (PDF)",
    });
    expect(invoice).toHaveAttribute("href", "https://wave.example/invoice.pdf");
    expect(invoice).toHaveAttribute("target", "_blank");
    // Invoice download must not be nested inside another link.
    expect(invoice.closest("a")).toBe(invoice);
    expect(orderLink.contains(invoice)).toBe(false);
    expect(viewDetails.contains(invoice)).toBe(false);

    expect(screen.getByText("In production")).toBeInTheDocument();
    expect(screen.getByText("$123.45 CAD")).toBeInTheDocument();
  });
});
