/**
 * Component tests for the checkout form's billing + pre-fill follow-ups.
 *
 * These render the real client component (with the cart and router mocked) and
 * assert the two user-visible behaviours the backend tests cannot see:
 *   1. Saved shipping/billing addresses pre-fill the form after the first order.
 *   2. The "billing same as shipping" checkbox collapses/expands a separate
 *      billing address section.
 *
 * The distinct-billing render is also written to the evidence directory as a
 * rendered-HTML artifact so a reviewer can see the actual checkout surface.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mockPush: vi.fn(),
  mockRefresh: vi.fn(),
  mockDispatch: vi.fn(),
  mockState: vi.fn(),
  mockPlaceOrder: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mocks.mockPush, refresh: mocks.mockRefresh }),
}));

vi.mock("@/components/cart/cart-provider", () => ({
  useCart: () => ({
    state: mocks.mockState(),
    dispatch: mocks.mockDispatch,
    hydrated: true,
  }),
}));

vi.mock("@/actions/checkout", () => ({
  placeOrder: mocks.mockPlaceOrder,
}));

import type { CartLine } from "@/lib/cart";

vi.mock("@/actions/payment", () => ({
  startPayment: vi.fn(async () => ({ ok: false, error: "unused" })),
}));

import { placeOrder } from "@/actions/checkout";
import { startPayment } from "@/actions/payment";
import { DEFAULT_SHIPPING_PRICING, type ShippingResult } from "@/lib/checkout";
import type { PaymentMethodOption } from "@/lib/payments/types";
import { CheckoutForm, deliveryLabel } from "./checkout-form";

// Only used to emit a reviewer-visible HTML artifact during no-mistakes runs;
// unset everywhere else so CI never writes outside the repository.
const EVIDENCE_DIR = process.env.NO_MISTAKES_EVIDENCE_DIR;

const CART_LINE = {
  id: "line-1",
  productId: 1,
  productName: "Business Cards 14pt + AQ",
  productHref: "/print-products/business-cards/business-cards-14pt-aq",
  variantId: "2",
  variantName: "14pt + AQ",
  optionIds: [542, 9, 30, 140, 133, 540],
  optionLabels: ["3.5 x 1.75", "250", "1 Side", "2-3 days", "Gloss AQ", "NO"],
  categorySlug: "business-cards",
  quantity: 250,
  price: 100,
  currency: "CAD",
  quotedAt: "2026-01-01T00:00:00.000Z",
  quotedQuantity: 250,
  quantitySteps: [250],
  printFileId: 42,
  printFileName: "art.pdf",
};

const CUSTOMER = {
  name: "Jane Doe",
  email: "jane@example.com",
  phone: "416-555-1234",
};

const SAVED_SHIPPING = {
  id: 1,
  label: "shipping" as const,
  recipient: "Jane Doe",
  line1: "315 Lambertlodge Ave",
  line2: null,
  city: "Toronto",
  province: "ON",
  postalCode: "M6G 3Y9",
  country: "Canada",
  updatedAt: "2026-01-01T00:00:00.000Z",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const SAVED_BILLING = {
  ...SAVED_SHIPPING,
  id: 2,
  label: "billing" as const,
  line1: "1 Yonge St",
  postalCode: "M5E 1W7",
};

function renderForm(props: {
  savedShipping?: typeof SAVED_SHIPPING | null;
  savedBilling?: typeof SAVED_BILLING | null;
  lines?: CartLine[];
  paymentMethods?: PaymentMethodOption[];
}) {
  mocks.mockState.mockReturnValue({ lines: props.lines ?? [CART_LINE] });
  render(
    <CheckoutForm
      customer={CUSTOMER}
      savedShipping={props.savedShipping ?? null}
      savedBilling={props.savedBilling ?? null}
      shippingPricing={DEFAULT_SHIPPING_PRICING}
      paymentMethods={props.paymentMethods ?? []}
    />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.mockPlaceOrder.mockResolvedValue({ ok: false, error: "unused" });
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CheckoutForm artwork gate", () => {
  it("shows a blocking state with a link back to cart when artwork is missing", () => {
    renderForm({
      savedShipping: SAVED_SHIPPING,
      savedBilling: null,
      lines: [{ ...CART_LINE, printFileId: null, printFileName: null }],
    });

    expect(screen.getByTestId("checkout-artwork-blocked")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to cart" })).toHaveAttribute(
      "href",
      "/cart"
    );
    expect(screen.queryByLabelText("Recipient *")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /place order/i })
    ).not.toBeInTheDocument();
  });

  it("allows the form for a Design it for me line without a file", () => {
    renderForm({
      savedShipping: SAVED_SHIPPING,
      savedBilling: null,
      lines: [
        {
          ...CART_LINE,
          printFileId: null,
          printFileName: null,
          designService: true,
          designFee: 25,
        },
      ],
    });

    expect(
      screen.queryByTestId("checkout-artwork-blocked")
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Recipient *")).toBeInTheDocument();
  });

  it("shows the oversized-artwork email note and sends the marker to the server", async () => {
    mocks.mockPlaceOrder.mockResolvedValueOnce({
      ok: true,
      orderId: 999,
      orderNumber: "GEM-1530",
      totals: { subtotal: 100, tax: 15.6, shipping: 20, total: 135.6 },
    });
    renderForm({
      savedShipping: SAVED_SHIPPING,
      savedBilling: null,
      lines: [
        {
          ...CART_LINE,
          printFileId: null,
          printFileName: null,
          artworkEmailRequired: true,
          artworkEmailFileName: "huge.pdf",
        },
      ],
    });

    const note = screen.getByTestId("checkout-line-artwork-email");
    expect(note).toHaveTextContent("64 MB");
    expect(note).toHaveTextContent("orders@gemprint.ca");
    expect(note).toHaveTextContent("order number");

    fireEvent.click(screen.getByRole("button", { name: /place order/i }));
    await waitFor(() => {
      expect(mocks.mockPlaceOrder).toHaveBeenCalledTimes(1);
    });
    const payload = mocks.mockPlaceOrder.mock.calls[0][0] as {
      lines: Record<string, unknown>[];
    };
    expect(payload.lines[0].artworkEmailRequired).toBe(true);
    expect(payload.lines[0].printFileId).toBeNull();
  });
});

describe("CheckoutForm billing + pre-fill", () => {
  it("pre-fills the shipping address from the saved shipping row", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, savedBilling: null });

    expect(screen.getByLabelText("Recipient *")).toHaveValue("Jane Doe");
    expect(screen.getByLabelText("Street address *")).toHaveValue(
      "315 Lambertlodge Ave"
    );
    expect(screen.getByLabelText("City *")).toHaveValue("Toronto");
    expect(screen.getByLabelText("Postal code *")).toHaveValue("M6G 3Y9");
  });

  it("restores the saved shipping address after switching back from pickup", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, savedBilling: null });

    fireEvent.click(screen.getByRole("button", { name: /pickup in toronto/i }));
    fireEvent.click(screen.getByRole("button", { name: /standard shipping/i }));

    expect(screen.getByLabelText("Street address *")).toHaveValue(
      "315 Lambertlodge Ave"
    );
  });

  it("keeps billing collapsed and checked when there is no distinct billing row", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, savedBilling: null });

    const checkbox = screen.getByRole("checkbox", {
      name: /billing address same as shipping/i,
    });
    expect(checkbox).toBeChecked();
    expect(screen.getAllByLabelText("Street address *")).toHaveLength(1);
  });

  it("expands a distinct billing section and pre-fills it from the saved billing row", () => {
    renderForm({
      savedShipping: SAVED_SHIPPING,
      savedBilling: SAVED_BILLING,
    });

    const checkbox = screen.getByRole("checkbox", {
      name: /billing address same as shipping/i,
    });
    expect(checkbox).not.toBeChecked();

    expect(screen.getAllByLabelText("Street address *")[1]).toHaveValue(
      "1 Yonge St"
    );
    expect(screen.getAllByLabelText("Postal code *")[1]).toHaveValue("M5E 1W7");
  });

  it("toggles the billing fields with the same-as-shipping checkbox", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, savedBilling: null });

    const checkbox = screen.getByRole("checkbox", {
      name: /billing address same as shipping/i,
    });

    fireEvent.click(checkbox);
    expect(screen.getAllByLabelText("Street address *")).toHaveLength(2);

    fireEvent.click(checkbox);
    expect(screen.getAllByLabelText("Street address *")).toHaveLength(1);
  });

  it("opens and hides per-line notes while preserving the typed text", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, savedBilling: null });

    fireEvent.click(screen.getByRole("button", { name: "Add notes" }));
    const notes = screen.getByLabelText("Notes for Business Cards 14pt + AQ");
    fireEvent.change(notes, { target: { value: "Round corners please" } });
    expect(notes).toHaveValue("Round corners please");

    fireEvent.click(screen.getByRole("button", { name: "Hide notes" }));
    expect(
      screen.queryByLabelText("Notes for Business Cards 14pt + AQ")
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Add notes" }));
    expect(
      screen.getByLabelText("Notes for Business Cards 14pt + AQ")
    ).toHaveValue("Round corners please");
  });

  it("shows a postal-code format hint instead of a prominent placeholder", () => {
    renderForm({ savedShipping: null, savedBilling: null });

    const postal = screen.getByLabelText("Postal code *");
    expect(postal).not.toHaveAttribute("placeholder");
    expect(postal).toHaveAccessibleDescription("Format: A1A 1A1");
  });

  it("shows the delivery amount live in the shipping row and summary once the postal code is valid", () => {
    renderForm({ savedShipping: null, savedBilling: null });

    const prompt = "Enter postal code to see the shipping rate";
    expect(screen.getAllByText(prompt)).toHaveLength(2);

    fireEvent.change(screen.getByLabelText("Postal code *"), {
      target: { value: "M6G 3Y9" },
    });

    expect(screen.queryByText(prompt)).not.toBeInTheDocument();
    const shippingRow = screen.getByRole("button", {
      name: /standard shipping/i,
    });
    expect(within(shippingRow).getByText("$20.00")).toBeInTheDocument();
    const summary = screen.getByRole("complementary");
    expect(within(summary).getByText("$20.00")).toBeInTheDocument();

    // Editing the postal code back to an invalid value updates both surfaces.
    fireEvent.change(screen.getByLabelText("Postal code *"), {
      target: { value: "M6G" },
    });
    expect(screen.queryByText("$20.00")).not.toBeInTheDocument();
    expect(screen.getAllByText(prompt)).toHaveLength(2);
  });

  it("shows Free in the shipping row and summary when the rate is waived", () => {
    renderForm({
      savedShipping: null,
      savedBilling: null,
      lines: [{ ...CART_LINE, price: 300 }],
    });

    fireEvent.change(screen.getByLabelText("Postal code *"), {
      target: { value: "M6G 3Y9" },
    });

    const shippingRow = screen.getByRole("button", {
      name: /standard shipping/i,
    });
    expect(within(shippingRow).getByText("Free")).toBeInTheDocument();
    const summary = screen.getByRole("complementary");
    expect(within(summary).getByText("Free")).toBeInTheDocument();
  });

  it("charges the $75 outside-Ontario flat rate in the shipping row and summary", () => {
    renderForm({ savedShipping: null, savedBilling: null });

    fireEvent.change(screen.getByLabelText("Postal code *"), {
      target: { value: "H2Y 1C6" },
    });

    const shippingRow = screen.getByRole("button", {
      name: /standard shipping/i,
    });
    expect(within(shippingRow).getByText("$75.00")).toBeInTheDocument();
    const summary = screen.getByRole("complementary");
    expect(within(summary).getByText("$75.00")).toBeInTheDocument();
  });

  it("shows Free pickup in the summary when pickup is selected", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, savedBilling: null });

    // The saved shipping address quotes $20.00 before switching to pickup.
    const shippingRow = screen.getByRole("button", {
      name: /standard shipping/i,
    });
    expect(within(shippingRow).getByText("$20.00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /pickup in toronto/i }));

    const summary = screen.getByRole("complementary");
    expect(within(summary).getByText("Free pickup")).toBeInTheDocument();

    // The Standard shipping row keeps quoting the saved Ontario address even
    // while pickup autofills the hidden form with the shop address.
    expect(within(shippingRow).getByText("$20.00")).toBeInTheDocument();
  });

  it("keeps the outside-Ontario rate in the shipping row after switching to pickup", () => {
    renderForm({ savedShipping: null, savedBilling: null });

    fireEvent.change(screen.getByLabelText("Postal code *"), {
      target: { value: "H2Y 1C6" },
    });

    const shippingRow = screen.getByRole("button", {
      name: /standard shipping/i,
    });
    expect(within(shippingRow).getByText("$75.00")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /pickup in toronto/i }));

    expect(within(shippingRow).getByText("$75.00")).toBeInTheDocument();
  });

  it("shows the design-service line and taxes it in the checkout summary", () => {
    renderForm({
      savedShipping: SAVED_SHIPPING,
      savedBilling: null,
      lines: [{ ...CART_LINE, designService: true, designFee: 25 }],
    });

    // Per-line and summary design-service lines (the line shows the whole-dollar
    // fee; the summary shows the cents-formatted amount).
    expect(screen.getAllByText("+ design service $25").length).toBeGreaterThan(
      0
    );
    const summary = screen.getByRole("complementary");
    const designRow = within(summary).getByTestId("summary-design-service");
    expect(designRow).toHaveTextContent("Design service");
    expect(designRow).toHaveTextContent("$25.00");

    // Items subtotal $100 + design $25 = $125 taxable; shipping $20 ->
    // HST 13% on $145 = $18.85; total $163.85.
    expect(within(summary).getByText("$100.00")).toBeInTheDocument();
    expect(within(summary).getByText("$18.85")).toBeInTheDocument();
    expect(within(summary).getByText("$163.85")).toBeInTheDocument();
    // Line total includes the fee.
    expect(screen.getAllByText("$125.00").length).toBeGreaterThan(0);
  });

  it("sends only the designService boolean to the server on submit", async () => {
    mocks.mockPlaceOrder.mockResolvedValueOnce({
      ok: true,
      orderId: 999,
      orderNumber: "GEM-1530",
      totals: { subtotal: 125, tax: 18.85, shipping: 20, total: 163.85 },
    });
    renderForm({
      savedShipping: SAVED_SHIPPING,
      savedBilling: null,
      lines: [{ ...CART_LINE, designService: true, designFee: 25 }],
    });

    fireEvent.click(screen.getByRole("button", { name: /place order/i }));

    await waitFor(() => {
      expect(mocks.mockPlaceOrder).toHaveBeenCalledTimes(1);
    });
    const payload = mocks.mockPlaceOrder.mock.calls[0][0] as {
      lines: Record<string, unknown>[];
    };
    expect(payload.lines[0].designService).toBe(true);
    expect(payload.lines[0]).not.toHaveProperty("designFee");
  });

  it("renders a distinct billing section (HTML artifact when NO_MISTAKES_EVIDENCE_DIR is set)", () => {
    mocks.mockState.mockReturnValue({ lines: [CART_LINE] });
    const { container } = render(
      <CheckoutForm
        customer={CUSTOMER}
        savedShipping={SAVED_SHIPPING}
        savedBilling={SAVED_BILLING}
        shippingPricing={DEFAULT_SHIPPING_PRICING}
      />
    );

    if (EVIDENCE_DIR) {
      mkdirSync(EVIDENCE_DIR, { recursive: true });
      writeFileSync(
        `${EVIDENCE_DIR}/checkout-form-rendered.html`,
        `<!doctype html><html><head><meta charset="utf-8"></head><body>${container.innerHTML}</body></html>`
      );
    }
    expect(screen.getAllByLabelText("Street address *")).toHaveLength(2);
  });
});

describe("deliveryLabel", () => {
  it("returns Free pickup for pickup", () => {
    const shipping: ShippingResult = {
      ok: true,
      band: "gta",
      rate: 0,
      waived: false,
    };
    expect(deliveryLabel("pickup", shipping)).toBe("Free pickup");
  });

  it("prompts for a postal code when shipping is not yet calculable", () => {
    expect(
      deliveryLabel("shipping", {
        ok: false,
        reason: "invalid-postal-code",
      })
    ).toBe("Enter postal code to see the shipping rate");
  });

  it("formats the outside-Ontario flat rate to two decimals", () => {
    expect(
      deliveryLabel("shipping", {
        ok: true,
        band: "outside",
        rate: 75,
        waived: false,
      })
    ).toBe("$75.00");
  });

  it("says Free when the shipping rate is waived", () => {
    expect(
      deliveryLabel("shipping", {
        ok: true,
        band: "gta",
        rate: 0,
        waived: true,
      })
    ).toBe("Free");
  });

  it("formats the live rate to two decimals", () => {
    expect(
      deliveryLabel("shipping", {
        ok: true,
        band: "ontario",
        rate: 25,
        waived: false,
      })
    ).toBe("$25.00");
  });
});

const PAYMENT_METHODS: PaymentMethodOption[] = [
  {
    id: "stripe",
    label: "Card — Stripe",
    description: "Pay securely with a credit or debit card.",
    mode: "automatic",
  },
];

const PAYMENT_METHODS_WITH_INTERAC: PaymentMethodOption[] = [
  ...PAYMENT_METHODS,
  {
    id: "interac",
    label: "Interac e-Transfer",
    description: "Send an e-Transfer from your online banking.",
    mode: "manual",
  },
];

const PAYMENT_METHODS_WITH_PAYPAL: PaymentMethodOption[] = [
  ...PAYMENT_METHODS,
  {
    id: "paypal",
    label: "PayPal",
    description: "Pay securely with your PayPal account or a card.",
    mode: "automatic",
  },
];

const INTERAC_ONLY: PaymentMethodOption[] = [
  {
    id: "interac",
    label: "Interac e-Transfer",
    description: "Send an e-Transfer from your online banking.",
    mode: "manual",
  },
];

const PLACED_TOTALS = { subtotal: 100, tax: 13, shipping: 20, total: 133 };

describe("CheckoutForm payment step", () => {
  const locationAssign = vi.fn();

  beforeEach(() => {
    Object.defineProperty(window, "location", {
      configurable: true,
      writable: true,
      value: { assign: locationAssign, href: "" },
    });
    locationAssign.mockClear();
  });

  it("keeps the quote-only flow when no payment provider is enabled", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, paymentMethods: [] });

    expect(
      screen.getByRole("button", { name: /place order/i })
    ).toBeInTheDocument();
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByText(/no payment is taken now/i)).toBeInTheDocument();
  });

  it("shows the payment step after the order is placed", async () => {
    vi.mocked(placeOrder).mockResolvedValue({
      ok: true,
      orderId: 1,
      orderNumber: "GEM-1530",
      totals: PLACED_TOTALS,
    });

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS,
    });

    fireEvent.click(
      screen.getByRole("button", { name: /continue to payment/i })
    );

    expect(
      await screen.findByRole("radio", { name: /card — stripe/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /pay now/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/GEM-1530/)).toBeInTheDocument();
  });

  it("redirects to the hosted checkout after choosing a method", async () => {
    vi.mocked(placeOrder).mockResolvedValue({
      ok: true,
      orderId: 1,
      orderNumber: "GEM-1530",
      totals: PLACED_TOTALS,
    });
    vi.mocked(startPayment).mockResolvedValue({
      ok: true,
      redirectTo: "https://checkout.stripe.com/pay/cs_1",
    });

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /continue to payment/i })
    );
    fireEvent.click(await screen.findByRole("button", { name: /pay now/i }));

    await waitFor(() => {
      expect(startPayment).toHaveBeenCalledWith({
        orderId: 1,
        providerId: "stripe",
      });
      expect(locationAssign).toHaveBeenCalledWith(
        "https://checkout.stripe.com/pay/cs_1"
      );
    });
  });

  it("shows an immediate redirecting state and locks the payment method while Stripe starts", async () => {
    vi.mocked(placeOrder).mockResolvedValue({
      ok: true,
      orderId: 1,
      orderNumber: "GEM-1530",
      totals: PLACED_TOTALS,
    });
    let resolveStart!: (
      value: Awaited<ReturnType<typeof startPayment>>
    ) => void;
    vi.mocked(startPayment).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStart = resolve;
        })
    );

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /continue to payment/i })
    );
    fireEvent.click(await screen.findByRole("button", { name: /pay now/i }));

    const redirectButton = await screen.findByRole("button", {
      name: /redirecting to secure payment/i,
    });
    expect(redirectButton).toBeDisabled();
    expect(
      screen.getByRole("radio", { name: /card — stripe/i })
    ).toBeDisabled();
    expect(
      screen.getByRole("button", {
        name: /cancel payment and start over/i,
      })
    ).toBeDisabled();

    resolveStart({
      ok: true,
      redirectTo: "https://checkout.stripe.com/pay/cs_1",
    });
    await waitFor(() => {
      expect(locationAssign).toHaveBeenCalledWith(
        "https://checkout.stripe.com/pay/cs_1"
      );
    });
  });

  it("keeps the manual wording while starting an Interac payment", async () => {
    vi.mocked(placeOrder).mockResolvedValue({
      ok: true,
      orderId: 1,
      orderNumber: "GP-2026-0001",
      totals: PLACED_TOTALS,
    });
    let resolveStart!: (
      value: Awaited<ReturnType<typeof startPayment>>
    ) => void;
    vi.mocked(startPayment).mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStart = resolve;
        })
    );

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS_WITH_INTERAC,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /continue to payment/i })
    );
    fireEvent.click(
      await screen.findByRole("radio", { name: /interac e-transfer/i })
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /continue to payment instructions/i,
      })
    );

    expect(
      await screen.findByRole("button", { name: /starting payment/i })
    ).toBeDisabled();
    expect(
      screen.queryByRole("button", {
        name: /redirecting to secure payment/i,
      })
    ).not.toBeInTheDocument();

    resolveStart({
      ok: true,
      redirectTo: "/checkout/confirmation?order=GP-2026-0001",
    });
    await waitFor(() => {
      expect(locationAssign).toHaveBeenCalledWith(
        "/checkout/confirmation?order=GP-2026-0001"
      );
    });
  });

  it("shows Interac e-Transfer alongside card and starts it without a hosted redirect", async () => {
    vi.mocked(placeOrder).mockResolvedValue({
      ok: true,
      orderId: 1,
      orderNumber: "GP-2026-0001",
      totals: PLACED_TOTALS,
    });
    vi.mocked(startPayment).mockResolvedValue({
      ok: true,
      redirectTo: "/checkout/confirmation?order=GP-2026-0001",
    });

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS_WITH_INTERAC,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /continue to payment/i })
    );

    const interac = await screen.findByRole("radio", {
      name: /interac e-transfer/i,
    });
    expect(
      screen.getByRole("radio", { name: /card — stripe/i })
    ).toBeInTheDocument();

    fireEvent.click(interac);
    const continueButton = screen.getByRole("button", {
      name: /continue to payment instructions/i,
    });
    expect(
      screen.getByText(/instructions for sending your payment/i)
    ).toBeInTheDocument();
    fireEvent.click(continueButton);

    await waitFor(() => {
      expect(startPayment).toHaveBeenCalledWith({
        orderId: 1,
        providerId: "interac",
      });
      expect(locationAssign).toHaveBeenCalledWith(
        "/checkout/confirmation?order=GP-2026-0001"
      );
    });
  });

  it("shows PayPal alongside card and redirects to the PayPal approve link", async () => {
    vi.mocked(placeOrder).mockResolvedValue({
      ok: true,
      orderId: 1,
      orderNumber: "GEM-1530",
      totals: PLACED_TOTALS,
    });
    vi.mocked(startPayment).mockResolvedValue({
      ok: true,
      redirectTo: "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-1",
    });

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS_WITH_PAYPAL,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /continue to payment/i })
    );

    const paypal = await screen.findByRole("radio", { name: /paypal/i });
    expect(
      screen.getByRole("radio", { name: /card — stripe/i })
    ).toBeInTheDocument();

    fireEvent.click(paypal);
    fireEvent.click(screen.getByRole("button", { name: /pay now/i }));

    await waitFor(() => {
      expect(startPayment).toHaveBeenCalledWith({
        orderId: 1,
        providerId: "paypal",
      });
      expect(locationAssign).toHaveBeenCalledWith(
        "https://www.sandbox.paypal.com/checkoutnow?token=PAYPAL-1"
      );
    });
  });

  it("shows the provider error and keeps the order on failure", async () => {
    vi.mocked(placeOrder).mockResolvedValue({
      ok: true,
      orderId: 1,
      orderNumber: "GEM-1530",
      totals: PLACED_TOTALS,
    });
    vi.mocked(startPayment).mockResolvedValue({
      ok: false,
      error: "That payment method is unavailable.",
    });

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS,
    });
    fireEvent.click(
      screen.getByRole("button", { name: /continue to payment/i })
    );
    fireEvent.click(await screen.findByRole("button", { name: /pay now/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That payment method is unavailable."
    );
    expect(locationAssign).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: /pay now/i })
    ).toBeInTheDocument();
  });

  it("restores a placed order for the same customer and can cancel it", async () => {
    window.sessionStorage.setItem(
      "gemprint:checkout:placed-order",
      JSON.stringify({
        customerEmail: CUSTOMER.email,
        order: {
          orderId: 1,
          orderNumber: "GEM-1530",
          totals: PLACED_TOTALS,
        },
      })
    );

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS,
      lines: [],
    });

    expect(
      await screen.findByRole("button", { name: /pay now/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/GEM-1530/)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /cancel payment and start over/i })
    );

    expect(screen.getByText(/your cart is empty/i)).toBeInTheDocument();
    expect(
      window.sessionStorage.getItem("gemprint:checkout:placed-order")
    ).toBeNull();
  });

  it("ignores a placed order stored for a different customer", () => {
    window.sessionStorage.setItem(
      "gemprint:checkout:placed-order",
      JSON.stringify({
        customerEmail: "someone-else@example.com",
        order: {
          orderId: 1,
          orderNumber: "GEM-1530",
          totals: PLACED_TOTALS,
        },
      })
    );

    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS,
      lines: [],
    });

    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    expect(screen.getByText(/your cart is empty/i)).toBeInTheDocument();
    expect(
      window.sessionStorage.getItem("gemprint:checkout:placed-order")
    ).toBeNull();
  });
});

describe("CheckoutForm payment note", () => {
  it("keeps the quote-only note when no rail is enabled", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, paymentMethods: [] });

    expect(screen.getByText(/no payment is taken now/i)).toBeInTheDocument();
    expect(screen.queryByText(/hosted page/i)).not.toBeInTheDocument();
  });

  it("scopes the hosted-page wording to automatic rails", () => {
    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS,
    });

    expect(
      screen.getByText(
        /processed securely on our payment provider's hosted page/i
      )
    ).toBeInTheDocument();
    expect(screen.queryByText(/online banking/i)).not.toBeInTheDocument();
  });

  it("shows Interac manual wording when Interac is the only rail", () => {
    renderForm({ savedShipping: SAVED_SHIPPING, paymentMethods: INTERAC_ONLY });

    expect(
      screen.getByText(/Pay by Interac e-Transfer from your online banking/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/hosted page/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/card details/i)).not.toBeInTheDocument();
  });

  it("covers both hosted-page and Interac wording when both are enabled", () => {
    renderForm({
      savedShipping: SAVED_SHIPPING,
      paymentMethods: PAYMENT_METHODS_WITH_INTERAC,
    });

    expect(
      screen.getByText(
        /card via Stripe on our payment provider's secure hosted page/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/or by Interac e-Transfer from your online banking/i)
    ).toBeInTheDocument();
  });
});
