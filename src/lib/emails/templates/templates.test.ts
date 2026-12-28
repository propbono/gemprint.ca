// @vitest-environment node
import type { Address, Client, Order } from "@/payload-types";
import { describe, expect, it } from "vitest";
import {
  buildOrderConfirmationData,
  buildOrderConfirmationEmail,
} from "./order-confirmation";
import {
  PAYMENT_RECEIPT_MISSING_AMOUNT_ERROR,
  buildPaymentReceiptData,
  buildPaymentReceiptEmail,
  paymentMethodLabelForProvider,
} from "./payment-receipt";
import { formatCad, formatOrderDate } from "./shared";

const SITE_URL = "https://gemprint.ca";
const LOGO_URL = `${SITE_URL}/images/gemprint-logo-email.png`;

const client = {
  id: 42,
  name: "Harbourline Coffee Roasters",
  email: "amina@harbourline.example",
  contacts: [{ name: "Amina Okonkwo", email: "amina@harbourline.example" }],
} as unknown as Client;

const address = {
  id: 5,
  client: 42,
  label: "shipping",
  recipient: "Amina Okonkwo",
  line1: "118 Sumach Street",
  city: "Toronto",
  province: "ON",
  postalCode: "M5A 3J9",
  country: "Canada",
} as unknown as Address;

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 1530,
    orderNumber: "GEM-1530",
    channel: "site",
    client: 42,
    jobStatus: "quote",
    invoiceStatus: "none",
    paymentStatus: "unpaid",
    items: [
      {
        product: { id: 1, name: "Business Cards" },
        quantity: 500,
        options: {
          optionIds: [1],
          labels: ["16 pt Silk Laminated", "4/4 colour"],
        },
        unitPrice: 0.196,
        lineTotal: 98,
        designFee: 0,
        priceSource: "catalog",
        printFile: { id: 7, displayName: "harbourline-cards-v3.pdf" },
      },
      {
        product: { id: 2, name: "Flyers" },
        quantity: 250,
        options: { optionIds: [2], labels: ["100 lb Gloss Text"] },
        unitPrice: 0.248,
        lineTotal: 62,
        designFee: 49,
        priceSource: "catalog",
        printFile: null,
      },
    ],
    totals: { subtotal: 209, shipping: 12, tax: 28.73, total: 249.73 },
    shippingAddress: address,
    createdAt: "2026-12-22T15:00:00.000Z",
    updatedAt: "2026-12-22T15:00:00.000Z",
    ...overrides,
  } as Order;
}

describe("shared formatters", () => {
  it("formats CAD amounts and Toronto dates", () => {
    expect(formatCad(249.73)).toBe("$249.73");
    expect(formatCad(0)).toBe("$0.00");
    expect(formatCad(undefined)).toBe("$0.00");
    expect(formatOrderDate("2026-12-22T15:00:00.000Z")).toBe(
      "December 22, 2026"
    );
    // Late-evening UTC is still the same day in Toronto winter time.
    expect(formatOrderDate("2026-12-23T03:30:00.000Z")).toBe(
      "December 22, 2026"
    );
  });
});

describe("order confirmation template", () => {
  it("renders the hosted PNG logo, order number, items and totals in html and text", () => {
    const data = buildOrderConfirmationData(makeOrder(), {
      siteUrl: SITE_URL,
      hasCustomerLogin: true,
      recipientName: "Amina Okonkwo",
    });
    const email = buildOrderConfirmationEmail(data);

    expect(email.subject).toContain("GEM-1530");
    expect(email.html).toContain(LOGO_URL);
    expect(email.html).toContain('alt="Gemprint"');
    expect(email.html).toContain('width="170"');
    expect(email.html).toContain('height="30"');
    expect(email.html).not.toContain("<svg");
    expect(email.text).toContain(LOGO_URL);

    for (const body of [email.html, email.text]) {
      expect(body).toContain("GEM-1530");
      expect(body).toContain("$98.00");
      expect(body).toContain("$62.00");
      expect(body).toContain("$49.00");
      expect(body).toContain("$209.00");
      expect(body).toContain("$12.00");
      expect(body).toContain("$28.73");
      expect(body).toContain("$249.73");
      expect(body).toContain("Design service");
      expect(body).toContain("harbourline-cards-v3.pdf");
    }

    expect(email.html).toContain("Thanks, Amina Okonkwo");
    expect(email.html).toContain(
      "https://gemprint.ca/checkout/confirmation?order=GEM-1530"
    );
    expect(email.html).toContain("https://gemprint.ca/account/orders/GEM-1530");
    expect(email.text).toContain(
      "https://gemprint.ca/checkout/confirmation?order=GEM-1530"
    );
  });

  it("renders a Discount line in html and text when the order has a discount", () => {
    const order = makeOrder({
      totals: {
        subtotal: 209,
        discount: 20.9,
        shipping: 12,
        tax: 26.01,
        total: 226.11,
      },
    });
    const data = buildOrderConfirmationData(order, {
      siteUrl: SITE_URL,
      hasCustomerLogin: true,
      recipientName: "Amina Okonkwo",
    });
    const email = buildOrderConfirmationEmail(data);

    expect(email.html).toContain("Discount");
    expect(email.html).toContain("-$20.90");
    expect(email.text).toContain("Discount: -$20.90");
    for (const body of [email.html, email.text]) {
      expect(body).toContain("$226.11");
    }
  });

  it("omits the Discount line when the order has no discount", () => {
    const data = buildOrderConfirmationData(makeOrder(), {
      siteUrl: SITE_URL,
      hasCustomerLogin: true,
    });
    const email = buildOrderConfirmationEmail(data);

    expect(email.html).not.toContain("Discount");
    expect(email.text).not.toContain("Discount");
  });

  it("escapes user-controlled HTML in names, items and artwork", () => {
    const order = makeOrder({
      items: [
        {
          product: { id: 1, name: '<script>alert("x")</script> Cards' },
          quantity: 1,
          options: { optionIds: [], labels: ["<b>bold</b>"] },
          unitPrice: 1,
          lineTotal: 1,
          designFee: 0,
          priceSource: "catalog",
          printFile: { id: 7, displayName: "<img src=x onerror=1>.pdf" },
        },
      ],
      totals: { subtotal: 1, shipping: 0, tax: 0, total: 1 },
    } as unknown as Order);
    const data = buildOrderConfirmationData(order, {
      siteUrl: SITE_URL,
      hasCustomerLogin: false,
      recipientName: 'Amina <script>alert("hi")</script>',
    });
    const email = buildOrderConfirmationEmail(data);

    expect(email.html).not.toContain("<script>alert");
    expect(email.html).not.toContain("<b>bold</b>");
    expect(email.html).not.toContain("<img src=x");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).toContain("&quot;x&quot;");
    expect(email.html).toContain("&lt;b&gt;bold&lt;/b&gt;");
    // No account link without a customer login.
    expect(email.html).not.toContain("/account/orders/");
    expect(email.text).not.toContain("/account/orders/");
  });

  it("does not render tracking details yet (slice 1)", () => {
    const order = makeOrder({
      trackingCarrier: "Canada Post",
      trackingNumber: "1234 5678 9012 3456",
      trackingUrl: "https://tracking.example/1234",
    } as Partial<Order>);
    const email = buildOrderConfirmationEmail(
      buildOrderConfirmationData(order, {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        recipientName: "Amina",
      })
    );
    for (const body of [email.html, email.text]) {
      expect(body).not.toContain("1234 5678 9012 3456");
      expect(body).not.toContain("tracking.example");
      expect(body).not.toContain("Canada Post");
    }
  });

  it("renders pickup details when an order has no shipping address", () => {
    const data = buildOrderConfirmationData(
      makeOrder({ shippingAddress: null } as Partial<Order>),
      { siteUrl: SITE_URL, hasCustomerLogin: true, recipientName: "Amina" }
    );
    expect(data.delivery?.label).toBe("Pickup in Toronto");
    const email = buildOrderConfirmationEmail(data);
    expect(email.html).toContain("Pickup in Toronto");
    expect(email.html).toContain("315-2 Lambertlodge Ave");
  });
  it("advertises only the enabled payment rails in the payment step", () => {
    const order = makeOrder();
    const withPaypal = buildOrderConfirmationEmail(
      buildOrderConfirmationData(order, {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        paymentMethods: [
          { id: "stripe", label: "Card — Stripe" },
          { id: "paypal", label: "PayPal" },
          { id: "interac", label: "Interac e-Transfer" },
        ],
      })
    );
    for (const body of [withPaypal.html, withPaypal.text]) {
      expect(body).toContain("PayPal");
      expect(body).toContain("card via Stripe, PayPal, or Interac e-Transfer");
    }

    const withoutPaypal = buildOrderConfirmationEmail(
      buildOrderConfirmationData(order, {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        paymentMethods: [
          { id: "stripe", label: "Card — Stripe" },
          { id: "interac", label: "Interac e-Transfer" },
        ],
      })
    );
    for (const body of [withoutPaypal.html, withoutPaypal.text]) {
      expect(body).not.toContain("PayPal");
      expect(body).toContain("card via Stripe or Interac e-Transfer");
    }

    const none = buildOrderConfirmationEmail(
      buildOrderConfirmationData(order, {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        paymentMethods: [],
      })
    );
    for (const body of [none.html, none.text]) {
      expect(body).not.toContain("PayPal");
      expect(body).toContain("follow up with payment instructions");
    }
  });
});

describe("payment receipt template", () => {
  const paidOrder = (overrides: Partial<Order> = {}) =>
    makeOrder({
      paymentStatus: "paid",
      paidAt: "2026-12-22T18:30:00.000Z",
      paymentProvider: "interac",
      paymentReference: "GEM-1530",
      paymentGross: 249.73,
      waveInvoiceNumber: "GEM-Invoice-0531",
      waveInvoiceUrl: "https://wave.example/view/bearer-view-secret",
      wavePdfUrl: "https://wave.example/pdf/GEM-Invoice-0531.pdf?token=abc",
      ...overrides,
    } as Partial<Order>);

  const receiptData = (
    order: Order,
    ctx: { siteUrl: string; hasCustomerLogin: boolean }
  ) => {
    const result = buildPaymentReceiptData(order, ctx);
    if (!result.ok) throw new Error(result.error);
    return result.data;
  };

  const receiptEmail = (
    order: Order,
    ctx: { siteUrl: string; hasCustomerLogin: boolean }
  ) => buildPaymentReceiptEmail(receiptData(order, ctx));

  it("renders the amount, method, paid date, invoice PDF link and account link", () => {
    const data = receiptData(paidOrder(), {
      siteUrl: SITE_URL,
      hasCustomerLogin: true,
    });
    const email = buildPaymentReceiptEmail(data);

    expect(data.paidAt).toBe("2026-12-22T18:30:00.000Z");
    expect(data.amount).toBe(249.73);
    expect(email.subject).toContain("Payment receipt");
    expect(email.subject).toContain("GEM-1530");
    expect(email.html).toContain(LOGO_URL);
    expect(email.text).toContain(LOGO_URL);
    for (const body of [email.html, email.text]) {
      expect(body).toContain("GEM-1530");
      expect(body).toContain("$249.73");
      expect(body).toContain("Interac e-Transfer");
      expect(body).toContain("GEM-Invoice-0531");
      expect(body).toContain("Download invoice (PDF)");
      expect(body).toContain("wave.example/pdf/GEM-Invoice-0531.pdf");
      expect(body).toContain("https://gemprint.ca/account/orders/GEM-1530");
    }
    expect(email.html).toContain("Date paid");
    expect(email.html).toContain("December 22, 2026");
    expect(email.text).toContain("Date paid: December 22, 2026");
    // Operator-only bearer view link is never rendered.
    expect(email.html).not.toContain("bearer-view-secret");
    expect(email.text).not.toContain("bearer-view-secret");
  });

  it("prefers paymentGross over totals.total", () => {
    const data = receiptData(
      paidOrder({
        paymentGross: 240,
        totals: { total: 999 } as Order["totals"],
      }),
      { siteUrl: SITE_URL, hasCustomerLogin: true }
    );
    expect(data.amount).toBe(240);
    const email = buildPaymentReceiptEmail(data);
    expect(email.html).toContain("$240.00");
    expect(email.html).not.toContain("$999.00");
  });

  it("falls back to a genuine positive totals.total when paymentGross is absent", () => {
    const data = receiptData(
      paidOrder({
        paymentGross: null,
        totals: { subtotal: 209, shipping: 12, tax: 28.73, total: 249.73 },
      }),
      { siteUrl: SITE_URL, hasCustomerLogin: true }
    );
    expect(data.amount).toBe(249.73);
    const email = buildPaymentReceiptEmail(data);
    expect(email.html).toContain("$249.73");
  });

  it("refuses to build a receipt when no real amount exists (never $0.00)", () => {
    for (const order of [
      paidOrder({ paymentGross: null, totals: {} }),
      paidOrder({
        paymentGross: 0,
        totals: { subtotal: 0, shipping: 0, tax: 0, total: 0 },
      }),
      paidOrder({
        paymentGross: Number.NaN,
        totals: { total: 0 } as Order["totals"],
      }),
      paidOrder({ paymentGross: -5, totals: { total: -1 } as Order["totals"] }),
    ]) {
      const result = buildPaymentReceiptData(order, {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error).toBe(PAYMENT_RECEIPT_MISSING_AMOUNT_ERROR);
      }
    }
  });

  it("omits the paid date when paidAt is missing instead of fabricating one", () => {
    const email = receiptEmail(
      paidOrder({
        paidAt: null,
        updatedAt: "2026-12-29T15:00:00.000Z",
      }),
      { siteUrl: SITE_URL, hasCustomerLogin: true }
    );
    expect(email.html).toContain("$249.73");
    expect(email.html).not.toContain("Date paid");
    expect(email.text).not.toContain("Date paid:");
    // Neither updatedAt nor the email-build date is presented as the paid date.
    expect(email.html).not.toContain("December 29, 2026");
    expect(email.text).not.toContain("December 29, 2026");
  });

  it("omits the paid date when paidAt is not a valid timestamp", () => {
    const data = receiptData(
      paidOrder({
        paidAt: "not-a-timestamp",
        updatedAt: "2026-12-29T15:00:00.000Z",
      }),
      { siteUrl: SITE_URL, hasCustomerLogin: true }
    );
    expect(data.paidAt).toBeNull();
    const email = buildPaymentReceiptEmail(data);
    expect(email.html).not.toContain("Date paid");
    expect(email.text).not.toContain("Date paid:");
  });

  it("strips CR/LF from the order number in the subject and preheader", () => {
    const data = receiptData(
      paidOrder({ orderNumber: "GEM-1530\r\nBcc: attacker@evil.test" }),
      { siteUrl: SITE_URL, hasCustomerLogin: true }
    );
    expect(data.orderNumber).toBe("GEM-1530 Bcc: attacker@evil.test");
    const email = buildPaymentReceiptEmail(data);
    expect(email.subject).not.toMatch(/[\r\n]/);
    expect(email.subject).toContain("GEM-1530");
    // Preheader is injected into the HTML layout; no CR/LF survives there.
    expect(email.html).not.toContain("GEM-1530\r");
    expect(email.html).not.toContain("GEM-1530\n");
    expect(email.html).toContain("GEM-1530 Bcc: attacker@evil.test");
    // Plain-text body keeps the order number on a single line.
    expect(email.text).not.toMatch(/^Bcc:/m);
  });

  it("falls back to the account link when no invoice PDF exists yet", () => {
    const email = receiptEmail(
      paidOrder({ wavePdfUrl: null, waveInvoiceNumber: null }),
      { siteUrl: SITE_URL, hasCustomerLogin: true }
    );
    expect(email.html).toContain("https://gemprint.ca/account/orders/GEM-1530");
    expect(email.html).not.toContain("Download invoice (PDF)");
    expect(email.text).not.toContain("Download invoice (PDF)");
    expect(email.text).toContain("https://gemprint.ca/account/orders/GEM-1530");
  });

  it("renders no link CTA for a manual client with no PDF and no login", () => {
    const email = receiptEmail(paidOrder({ wavePdfUrl: null }), {
      siteUrl: SITE_URL,
      hasCustomerLogin: false,
    });
    expect(email.html).not.toContain("Download invoice (PDF)");
    expect(email.html).not.toContain("/account/orders/");
    expect(email.html).not.toContain("wave.example");
    expect(email.text).not.toContain("/account/orders/");
    expect(email.html).toContain("Keep this email as your receipt");
  });

  it("ignores non-http invoice URLs and escapes user data", () => {
    const data = receiptData(
      paidOrder({
        wavePdfUrl: "javascript:alert(1)",
        paymentReference: '<script>"x"</script>',
      }),
      { siteUrl: SITE_URL, hasCustomerLogin: true }
    );
    expect(data.invoicePdfUrl).toBeNull();
    const email = buildPaymentReceiptEmail(data);
    expect(email.html).not.toContain("javascript:alert");
    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
  });

  it("maps provider ids to customer-facing method labels", () => {
    expect(paymentMethodLabelForProvider("interac")).toBe("Interac e-Transfer");
    expect(paymentMethodLabelForProvider("stripe")).toBe("Credit card");
    expect(paymentMethodLabelForProvider("paypal")).toBe("PayPal");
    expect(paymentMethodLabelForProvider("PAYPAL")).toBe("PayPal");
    expect(paymentMethodLabelForProvider(null)).toBe("Payment");
  });
});
