import type { Order } from "@/payload-types";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getCurrentCustomer: vi.fn(),
  getMyOrder: vi.fn(),
  getMyOrderByNumber: vi.fn(),
  reconcileStripeCheckoutSession: vi.fn(),
  reconcilePaypalOrder: vi.fn(),
  latestPaypalAttemptDeclined: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
  useRouter: () => ({ refresh: mocks.refresh }),
}));
vi.mock("@/lib/payments/providers/stripe-reconcile", () => ({
  reconcileStripeCheckoutSession: mocks.reconcileStripeCheckoutSession,
}));
vi.mock("@/lib/payments/providers/paypal-reconcile", () => ({
  reconcilePaypalOrder: mocks.reconcilePaypalOrder,
}));
vi.mock("next/image", () => ({
  default: () => null,
}));
vi.mock("@/lib/payments/paypal-attempt-state", () => ({
  latestPaypalAttemptDeclined: mocks.latestPaypalAttemptDeclined,
}));
vi.mock("@/lib/customer-auth", () => ({
  getCurrentCustomer: mocks.getCurrentCustomer,
  getMyOrder: mocks.getMyOrder,
  getMyOrderByNumber: mocks.getMyOrderByNumber,
}));
vi.mock("@/components/checkout/pay-now-button", () => ({
  PayNowButton: () => <button type="button">stub pay now</button>,
}));

import ConfirmationPage from "@/app/(checkout)/checkout/confirmation/page";

const CUSTOMER = { id: 10, name: "Jane Doe", email: "jane@example.com" };

function fakeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 1,
    orderNumber: "GP-2026-0001",
    client: 42,
    channel: "site",
    jobStatus: "paid",
    invoiceStatus: "none",
    items: [],
    paymentProvider: "interac",
    paymentStatus: "pending",
    totals: { subtotal: 133.5, tax: 17.36, shipping: 0, total: 150.86 },
    updatedAt: "2026-01-01T00:00:00.000Z",
    createdAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  } as Order;
}

async function renderPage(order: Order, refreshedOrder: Order = order) {
  mocks.getMyOrderByNumber.mockResolvedValue(order);
  mocks.getMyOrder.mockResolvedValue(refreshedOrder);
  const element = await ConfirmationPage({
    searchParams: Promise.resolve({
      order: order.orderNumber ?? String(order.id),
    }),
  });
  return render(element);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCurrentCustomer.mockResolvedValue(CUSTOMER);
  mocks.reconcileStripeCheckoutSession.mockResolvedValue("pending");
  mocks.reconcilePaypalOrder.mockResolvedValue("pending");
  mocks.latestPaypalAttemptDeclined.mockResolvedValue(false);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("checkout confirmation — Interac e-Transfer instructions", () => {
  it("renders the instructions block for a pending interac order", async () => {
    await renderPage(fakeOrder());

    const block = screen.getByRole("region", {
      name: /pay by interac e-transfer/i,
    });
    expect(block).toHaveTextContent("maimuna.gabeyre@gemprint.ca");
    expect(block).toHaveTextContent("$150.86 CAD");
    expect(block).toHaveTextContent("GP-2026-0001");
    expect(block).toHaveTextContent(/message \(memo\)/i);
    expect(block).toHaveTextContent(/auto-deposit is on/i);
    expect(block).toHaveTextContent(/no security question/i);
    expect(block).toHaveTextContent(/awaiting payment/i);
    expect(block).not.toHaveTextContent(/production starts now/i);
    // The whole order number appears in the page header too.
    expect(screen.getAllByText(/GP-2026-0001/).length).toBeGreaterThan(0);
  });

  it("switches to the paid state when the order's paymentStatus is paid", async () => {
    await renderPage(
      fakeOrder({
        paymentStatus: "paid",
        jobStatus: "paid",
        paidAt: "2026-01-02T00:00:00.000Z",
      })
    );

    const block = screen.getByRole("region", {
      name: /pay by interac e-transfer/i,
    });
    expect(block).toHaveTextContent(/^Pay by Interac e-Transfer/);
    expect(block).toHaveTextContent(/\bpaid\b/i);
    expect(block).toHaveTextContent(/production starts now/i);
    expect(block).not.toHaveTextContent(/awaiting payment/i);
    expect(document.body).toHaveTextContent(/payment received/i);
  });

  it("copies the payment details to the clipboard", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    await renderPage(fakeOrder());
    fireEvent.click(
      screen.getByRole("button", { name: /copy payment details/i })
    );

    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("maimuna.gabeyre@gemprint.ca")
    );
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("$150.86 CAD")
    );
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("GP-2026-0001")
    );
    expect(
      await screen.findByRole("button", { name: /copied payment details/i })
    ).toBeInTheDocument();
  });

  it("does not render interac instructions for an automatic Stripe order", async () => {
    await renderPage(
      fakeOrder({ paymentProvider: "stripe", paymentStatus: "pending" })
    );

    expect(
      screen.queryByRole("region", { name: /pay by interac e-transfer/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/maimuna.gabeyre@gemprint.ca/)
    ).not.toBeInTheDocument();
  });
});

describe("checkout confirmation — Stripe return reconciliation", () => {
  it("reconciles a pending Stripe order on return and shows Payment received", async () => {
    const pending = fakeOrder({
      id: 3,
      orderNumber: "GEM-1531",
      paymentProvider: "stripe",
      paymentStatus: "pending",
      paymentReference: "cs_test_1",
      totals: { subtotal: 31, tax: 6.63, shipping: 20, total: 57.63 },
    });
    const paid = {
      ...pending,
      paymentStatus: "paid",
      jobStatus: "paid",
      paidAt: "2026-01-02T00:00:00.000Z",
    } as Order;
    mocks.reconcileStripeCheckoutSession.mockResolvedValue("paid");

    await renderPage(pending, paid);

    expect(mocks.reconcileStripeCheckoutSession).toHaveBeenCalledWith(
      pending,
      "cs_test_1"
    );
    expect(document.body).toHaveTextContent(/payment received/i);
    expect(document.body).not.toHaveTextContent(
      /confirming your payment with stripe/i
    );
  });

  it("shows the Stripe confirming copy while the order remains pending", async () => {
    const pending = fakeOrder({
      id: 3,
      orderNumber: "GEM-1531",
      paymentProvider: "stripe",
      paymentStatus: "pending",
      paymentReference: "cs_test_1",
    });

    await renderPage(pending);

    expect(mocks.reconcileStripeCheckoutSession).toHaveBeenCalledWith(
      pending,
      "cs_test_1"
    );
    expect(document.body).toHaveTextContent(
      /confirming your payment with stripe/i
    );
    expect(document.body).not.toHaveTextContent(/payment is pending/i);
  });

  it("does not reconcile Interac pending orders", async () => {
    await renderPage(fakeOrder());

    expect(mocks.reconcileStripeCheckoutSession).not.toHaveBeenCalled();
    expect(mocks.reconcilePaypalOrder).not.toHaveBeenCalled();
  });
});

describe("checkout confirmation — PayPal return capture/reconciliation", () => {
  it("captures/reconciles a pending PayPal order on return and shows Payment received", async () => {
    const pending = fakeOrder({
      id: 5,
      orderNumber: "GEM-1533",
      paymentProvider: "paypal",
      paymentStatus: "pending",
      paymentReference: "PAYPAL-ORDER-1",
    });
    const paid = {
      ...pending,
      paymentStatus: "paid",
      jobStatus: "paid",
      paidAt: "2026-01-02T00:00:00.000Z",
    } as Order;
    mocks.reconcilePaypalOrder.mockResolvedValue("paid");

    await renderPage(pending, paid);

    expect(mocks.reconcilePaypalOrder).toHaveBeenCalledWith(
      pending,
      "PAYPAL-ORDER-1"
    );
    expect(mocks.reconcileStripeCheckoutSession).not.toHaveBeenCalled();
    expect(document.body).toHaveTextContent(/payment received/i);
    expect(document.body).not.toHaveTextContent(
      /confirming your payment with paypal/i
    );
  });

  it("shows the PayPal confirming copy while the order remains pending", async () => {
    const pending = fakeOrder({
      id: 5,
      orderNumber: "GEM-1533",
      paymentProvider: "paypal",
      paymentStatus: "pending",
      paymentReference: "PAYPAL-ORDER-1",
    });

    await renderPage(pending);

    expect(mocks.reconcilePaypalOrder).toHaveBeenCalledWith(
      pending,
      "PAYPAL-ORDER-1"
    );
    expect(document.body).toHaveTextContent(
      /confirming your payment with paypal/i
    );
    expect(document.body).not.toHaveTextContent(/payment is pending/i);
  });

  it("offers the PayPal retry button when a PayPal payment was cancelled", async () => {
    vi.stubEnv("PAYPAL_CLIENT_ID", "paypal_client_id");
    vi.stubEnv("PAYPAL_CLIENT_SECRET", "paypal_client_secret");
    vi.stubEnv("PAYPAL_WEBHOOK_ID", "paypal_webhook_id");
    vi.stubEnv("PAYMENTS_ENABLED", "");
    vi.stubEnv("PAYPAL_PAYMENTS_ENABLED", "");
    const pending = fakeOrder({
      id: 5,
      orderNumber: "GEM-1533",
      paymentProvider: "paypal",
      paymentStatus: "pending",
      paymentReference: "PAYPAL-ORDER-1",
    });
    mocks.getMyOrderByNumber.mockResolvedValue(pending);
    mocks.getMyOrder.mockResolvedValue(pending);
    const element = await ConfirmationPage({
      searchParams: Promise.resolve({
        order: pending.orderNumber ?? String(pending.id),
        cancelled: "1",
      }),
    });
    render(element);

    expect(
      screen.getByRole("button", { name: /stub pay now/i })
    ).toBeInTheDocument();
    expect(mocks.reconcilePaypalOrder).toHaveBeenCalledWith(
      pending,
      "PAYPAL-ORDER-1"
    );
  });
});

describe("checkout confirmation — declined PayPal attempt retry", () => {
  function stubPaypalEnv() {
    vi.stubEnv("PAYPAL_CLIENT_ID", "paypal_client_id");
    vi.stubEnv("PAYPAL_CLIENT_SECRET", "paypal_client_secret");
    vi.stubEnv("PAYPAL_WEBHOOK_ID", "paypal_webhook_id");
    vi.stubEnv("PAYMENTS_ENABLED", "");
    vi.stubEnv("PAYPAL_PAYMENTS_ENABLED", "");
  }

  function pendingPaypalOrder(overrides: Partial<Order> = {}): Order {
    return fakeOrder({
      id: 5,
      orderNumber: "GEM-1533",
      paymentProvider: "paypal",
      paymentStatus: "pending",
      paymentReference: "PAYPAL-ORDER-1",
      ...overrides,
    });
  }

  it("shows the failure state and offers a retry for a declined PayPal attempt", async () => {
    stubPaypalEnv();
    mocks.latestPaypalAttemptDeclined.mockResolvedValue(true);

    await renderPage(pendingPaypalOrder());

    expect(document.body).toHaveTextContent(
      /your payment could not be completed/i
    );
    expect(document.body).toHaveTextContent(/you can try again/i);
    expect(
      screen.getByRole("button", { name: /stub pay now/i })
    ).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent(
      /confirming your payment with paypal/i
    );
  });

  it("keeps the confirming state without a retry while the latest attempt is not declined", async () => {
    stubPaypalEnv();
    mocks.latestPaypalAttemptDeclined.mockResolvedValue(false);

    await renderPage(pendingPaypalOrder());

    expect(document.body).toHaveTextContent(
      /confirming your payment with paypal/i
    );
    expect(
      screen.queryByRole("button", { name: /stub pay now/i })
    ).not.toBeInTheDocument();
  });

  it.each(["paid", "refunded", "failed"] as const)(
    "never offers a retry for a %s PayPal order even when an attempt is declined",
    async (paymentStatus) => {
      stubPaypalEnv();
      mocks.latestPaypalAttemptDeclined.mockResolvedValue(true);

      await renderPage(pendingPaypalOrder({ paymentStatus }));

      expect(
        screen.queryByRole("button", { name: /stub pay now/i })
      ).not.toBeInTheDocument();
    }
  );
});

describe("checkout confirmation — failed payment", () => {
  it("hides the retry button and points the customer to support", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_123");
    vi.stubEnv("PAYMENTS_ENABLED", "");
    vi.stubEnv("STRIPE_PAYMENTS_ENABLED", "");
    await renderPage(
      fakeOrder({
        id: 6,
        orderNumber: "GEM-1534",
        paymentProvider: "stripe",
        paymentStatus: "failed",
      })
    );

    expect(document.body).toHaveTextContent(
      /your payment could not be completed/i
    );
    expect(document.body).toHaveTextContent(/orders@gemprint\.ca/i);
    expect(
      screen.queryByRole("button", { name: /stub pay now/i })
    ).not.toBeInTheDocument();
  });

  it("hides Interac instructions for a failed Interac order", async () => {
    await renderPage(
      fakeOrder({
        id: 7,
        orderNumber: "GEM-1535",
        paymentProvider: "interac",
        paymentStatus: "failed",
      })
    );

    expect(document.body).toHaveTextContent(
      /your payment could not be completed/i
    );
    expect(
      screen.queryByRole("region", { name: /pay by interac e-transfer/i })
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/maimuna\.gabeyre@gemprint\.ca/)
    ).not.toBeInTheDocument();
  });

  it("hides Interac instructions for a refunded Interac order", async () => {
    await renderPage(
      fakeOrder({
        id: 8,
        orderNumber: "GEM-1536",
        paymentProvider: "interac",
        paymentStatus: "refunded",
      })
    );

    expect(document.body).toHaveTextContent(/refunded/i);
    expect(
      screen.queryByRole("region", { name: /pay by interac e-transfer/i })
    ).not.toBeInTheDocument();
  });
});

describe("checkout confirmation — order discount breakdown", () => {
  it("renders a Discount line when the order has a nonzero discount", async () => {
    await renderPage(
      fakeOrder({
        paymentProvider: "stripe",
        paymentStatus: "paid",
        totals: {
          subtotal: 133.5,
          discount: 20,
          tax: 14.76,
          shipping: 0,
          total: 128.26,
        },
      })
    );

    expect(screen.getByText("Discount")).toBeInTheDocument();
    expect(screen.getByText("-$20.00 CAD")).toBeInTheDocument();
    expect(screen.getByText("$128.26 CAD")).toBeInTheDocument();
  });

  it("omits the Discount line when the order has no discount", async () => {
    await renderPage(fakeOrder());

    expect(screen.queryByText("Discount")).not.toBeInTheDocument();
  });
});

describe("checkout confirmation — oversized artwork email note", () => {
  it("tells the customer where to email artwork with their order number", async () => {
    await renderPage(
      fakeOrder({
        orderNumber: "GEM-1540",
        paymentProvider: "stripe",
        paymentStatus: "paid",
        items: [{ options: { artworkEmailRequired: true } }] as never,
      })
    );

    const note = screen.getByTestId("confirmation-artwork-email");
    expect(note).toHaveTextContent("orders@gemprint.ca");
    expect(note).toHaveTextContent("GEM-1540");
  });

  it("does not show the email note for normal orders", async () => {
    await renderPage(
      fakeOrder({
        paymentProvider: "stripe",
        paymentStatus: "paid",
        items: [{ options: { optionIds: [1] } }] as never,
      })
    );

    expect(
      screen.queryByTestId("confirmation-artwork-email")
    ).not.toBeInTheDocument();
  });
});
