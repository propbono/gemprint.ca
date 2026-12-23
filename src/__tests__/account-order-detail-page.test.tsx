import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  isStorefrontEnabled: vi.fn(),
  getCurrentCustomer: vi.fn(),
  getMyOrderByNumber: vi.fn(),
  getOrderRestrictedDetails: vi.fn(),
  redirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  redirect: mocks.redirect,
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

vi.mock("@/lib/storefront", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/storefront")>();
  return { ...actual, isStorefrontEnabled: mocks.isStorefrontEnabled };
});

vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
  getMyOrderByNumber: mocks.getMyOrderByNumber,
}));

vi.mock("@/lib/account-order-details", () => ({
  getOrderRestrictedDetails: mocks.getOrderRestrictedDetails,
}));

vi.mock("@/components/account/reorder-button", () => ({
  ReorderButton: ({ orderNumber }: { orderNumber: string }) => (
    <button type="button">Order again {orderNumber}</button>
  ),
}));

import AccountOrderDetailPage, {
  generateMetadata,
} from "@/app/(public)/account/orders/[orderNumber]/page";

const CUSTOMER = {
  id: 10,
  name: "Jane Doe",
  email: "jane@example.com",
  client: 42,
};

const ORDER = {
  id: 500,
  orderNumber: "GEM-1530",
  createdAt: "2026-12-26T12:00:00.000Z",
  jobStatus: "in_production",
  paymentStatus: "paid",
  invoiceStatus: "SENT",
  wavePdfUrl: "https://wave.example/invoice.pdf",
  shippingAddress: 9,
  totals: {
    subtotal: 100,
    tax: 13,
    shipping: 10.45,
    total: 123.45,
  },
  items: [
    {
      id: "item-1",
      product: 1,
      quantity: 250,
      options: { optionIds: [4], labels: ["3.5 x 2", "Matte"] },
      unitPrice: 0.4,
      lineTotal: 100,
      designFee: 25,
      printFile: 77,
    },
  ],
};

const DETAILS = {
  // Operator-only fields must never be returned to the customer view or rendered.
  notes: "Pickup in Toronto.\nPlease call before printing.",
  shippingAddress: {
    id: 9,
    recipient: "Jane Doe",
    line1: "315 Lambertlodge Ave",
    city: "Toronto",
    province: "ON",
    postalCode: "M6G 3Y9",
    country: "Canada",
  },
  productNames: new Map([[1, "Business Cards"]]),
  artworkFileNames: new Map([[77, "cards-final.pdf"]]),
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.isStorefrontEnabled.mockReturnValue(true);
  mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);
  mocks.getMyOrderByNumber.mockResolvedValue(ORDER);
  mocks.getOrderRestrictedDetails.mockResolvedValue(DETAILS);
});

async function renderPage(orderNumber = "GEM-1530") {
  const element = await AccountOrderDetailPage({
    params: Promise.resolve({ orderNumber }),
  });
  render(element);
}

describe("account order detail page", () => {
  it("renders the signed-in customer's own order with items, totals and address but never operator-only notes", async () => {
    await renderPage();

    expect(
      screen.getByRole("heading", { name: "GEM-1530" })
    ).toBeInTheDocument();
    expect(screen.getByText("Business Cards")).toBeInTheDocument();
    expect(screen.getByText("Quantity: 250")).toBeInTheDocument();
    expect(screen.getByText("3.5 x 2 · Matte")).toBeInTheDocument();
    expect(screen.getByText("cards-final.pdf")).toBeInTheDocument();
    expect(screen.getByText("$25.00")).toBeInTheDocument();
    expect(screen.getByText("$100.00")).toBeInTheDocument();
    expect(screen.getByText("$123.45 CAD")).toBeInTheDocument();
    expect(screen.getByText("315 Lambertlodge Ave")).toBeInTheDocument();
    expect(screen.queryByText("Order notes")).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Please call before printing/)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Pickup in Toronto/)).not.toBeInTheDocument();

    const invoice = screen.getByRole("link", {
      name: "Download invoice (PDF)",
    });
    expect(invoice).toHaveAttribute("href", "https://wave.example/invoice.pdf");
    expect(
      screen.getByRole("button", { name: /Order again GEM-1530/ })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to my orders" })
    ).toHaveAttribute("href", "/account");
  });

  it("404s another customer's order (ownership-check lookup returns null)", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue(null);

    await expect(
      AccountOrderDetailPage({
        params: Promise.resolve({ orderNumber: "GEM-9999" }),
      })
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("redirects signed-out visitors to /account", async () => {
    mocks.getCurrentCustomer.mockResolvedValue(null);

    await expect(
      AccountOrderDetailPage({
        params: Promise.resolve({ orderNumber: "GEM-1530" }),
      })
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mocks.redirect).toHaveBeenCalledWith("/account");
    expect(mocks.getMyOrderByNumber).not.toHaveBeenCalled();
  });

  it("404s the page and metadata when the storefront flag is off", async () => {
    mocks.isStorefrontEnabled.mockReturnValue(false);

    await expect(
      AccountOrderDetailPage({
        params: Promise.resolve({ orderNumber: "GEM-1530" }),
      })
    ).rejects.toThrow("NEXT_NOT_FOUND");
    await expect(
      generateMetadata({
        params: Promise.resolve({ orderNumber: "GEM-1530" }),
      })
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(mocks.getCurrentCustomer).not.toHaveBeenCalled();
  });
});
