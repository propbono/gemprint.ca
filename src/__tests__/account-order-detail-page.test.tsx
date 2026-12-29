import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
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

import AccountOrderDetailPage from "@/app/(public)/account/orders/[orderNumber]/page";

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

  it("renders a Discount line when the order has a nonzero discount", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      totals: {
        subtotal: 100,
        discount: 20,
        tax: 13,
        shipping: 10.45,
        total: 103.45,
      },
    });

    await renderPage();

    expect(screen.getByText("Discount")).toBeInTheDocument();
    expect(screen.getByText("-$20.00 CAD")).toBeInTheDocument();
    expect(screen.getByText("$103.45 CAD")).toBeInTheDocument();
  });

  it("omits the Discount line when the order has no discount", async () => {
    await renderPage();

    expect(screen.queryByText("Discount")).not.toBeInTheDocument();
  });

  it("renders a tracking block with carrier, number and a Track shipment link", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      jobStatus: "shipped",
      trackingCarrier: "Canada Post",
      trackingNumber: "CP123456789",
      trackingUrl: "https://www.canadapost-postescanada.ca/track/CP123456789",
    });

    await renderPage();

    expect(
      screen.getByRole("heading", { name: "Tracking" })
    ).toBeInTheDocument();
    expect(screen.getByText("Canada Post")).toBeInTheDocument();
    expect(screen.getByText("CP123456789")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: "Track shipment" });
    expect(link).toHaveAttribute(
      "href",
      "https://www.canadapost-postescanada.ca/track/CP123456789"
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("renders carrier and number without a link when no tracking URL is set", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      jobStatus: "shipped",
      trackingCarrier: "UPS",
      trackingNumber: "1Z999AA1",
    });

    await renderPage();

    expect(screen.getByText("UPS")).toBeInTheDocument();
    expect(screen.getByText("1Z999AA1")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Track shipment" })
    ).not.toBeInTheDocument();
  });

  it("hides the tracking block when no tracking info is present", async () => {
    await renderPage();

    expect(
      screen.queryByRole("heading", { name: "Tracking" })
    ).not.toBeInTheDocument();
  });

  it("hides the tracking block until the order is shipped or delivered", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      jobStatus: "in_production",
      trackingCarrier: "Canada Post",
      trackingNumber: "CP123456789",
      trackingUrl: "https://www.canadapost-postescanada.ca/track/CP123456789",
    });

    await renderPage();

    expect(
      screen.queryByRole("heading", { name: "Tracking" })
    ).not.toBeInTheDocument();
    expect(screen.queryByText("CP123456789")).not.toBeInTheDocument();
  });

  it("never renders an unsafe tracking URL as a link", async () => {
    mocks.getMyOrderByNumber.mockResolvedValue({
      ...ORDER,
      jobStatus: "shipped",
      trackingCarrier: "Canada Post",
      trackingNumber: "CP123456789",
      trackingUrl: "javascript:alert(1)",
    });

    await renderPage();

    expect(screen.getByText("Canada Post")).toBeInTheDocument();
    expect(screen.getByText("CP123456789")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Track shipment" })
    ).not.toBeInTheDocument();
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
});
