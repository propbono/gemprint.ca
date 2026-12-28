// @vitest-environment node
import type { Order } from "@/payload-types";
import { describe, expect, it } from "vitest";
import { buildInvoiceReadyData, buildInvoiceReadyEmail } from "./invoice-ready";
import {
  buildOrderCancelledData,
  buildOrderCancelledEmail,
} from "./order-cancelled";
import {
  buildShippedTrackingData,
  buildShippedTrackingEmail,
} from "./shipped-tracking";

const SITE_URL = "https://gemprint.ca";
const LOGO_URL = `${SITE_URL}/images/gemprint-logo-email.png`;

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 1530,
    orderNumber: "GEM-1530",
    channel: "site",
    client: {
      id: 42,
      name: "Harbourline Coffee Roasters",
      email: "amina@harbourline.example",
      contacts: [],
    },
    jobStatus: "paid",
    invoiceStatus: "SENT",
    paymentStatus: "unpaid",
    items: [
      {
        product: { id: 1, name: "Business Cards" },
        quantity: 500,
        options: { optionIds: [1], labels: ["16 pt Silk Laminated"] },
        unitPrice: 0.196,
        lineTotal: 98,
        designFee: 0,
        priceSource: "catalog",
        printFile: null,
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
    trackingCarrier: "Canada Post",
    trackingNumber: "1234 5678 9012 3456",
    trackingUrl: "https://www.canadapost-postescanada.ca/track/1234567890",
    createdAt: "2026-12-19T15:00:00.000Z",
    updatedAt: "2026-12-29T15:00:00.000Z",
    ...overrides,
  } as Order;
}

function invoiceOrder(overrides: Partial<Order> = {}): Order {
  return makeOrder({
    waveInvoiceNumber: "GEM-Invoice-0531",
    waveInvoiceUrl: "https://wave.example/view/bearer-view-secret",
    wavePdfUrl: "https://wave.example/pdf/GEM-Invoice-0531.pdf?token=abc",
    waveInvoicedAt: "2026-12-23T15:00:00.000Z",
    ...overrides,
  });
}

describe("invoice-ready template — unpaid variant", () => {
  it("renders the invoice summary, How to pay box and PDF + account links", () => {
    const order = invoiceOrder({ paymentStatus: "unpaid" });
    const data = buildInvoiceReadyData(order, {
      siteUrl: SITE_URL,
      hasCustomerLogin: true,
      recipientName: "Amina Okonkwo",
    });
    const email = buildInvoiceReadyEmail(data);

    expect(email.subject).toContain("GEM-Invoice-0531");
    expect(email.subject).toContain("GEM-1530");
    expect(email.html).toContain(LOGO_URL);
    expect(email.text).toContain(LOGO_URL);
    for (const body of [email.html, email.text]) {
      expect(body).toContain("GEM-Invoice-0531");
      expect(body).toContain("GEM-1530");
      expect(body).toContain("$249.73");
      expect(body).toContain("How to pay");
      expect(body).toContain("maimuna.gabeyre@gemprint.ca");
      expect(body).toContain("Auto-deposit is on");
      expect(body).toContain("Amount due");
      expect(body).toContain("Download invoice (PDF)");
      expect(body).toContain("wave.example/pdf/GEM-Invoice-0531.pdf");
      expect(body).toContain("https://gemprint.ca/account/orders/GEM-1530");
    }
    // Operator-only Wave bearer view URL is never rendered.
    expect(email.html).not.toContain("bearer-view-secret");
    expect(email.text).not.toContain("bearer-view-secret");
    expect(email.html).not.toContain("PAID");
  });

  it("omits the PDF button when wavePdfUrl is absent or not http(s)", () => {
    for (const wavePdfUrl of [null, "javascript:alert(1)", "not a url"]) {
      const email = buildInvoiceReadyEmail(
        buildInvoiceReadyData(
          invoiceOrder({ paymentStatus: "unpaid", wavePdfUrl }),
          { siteUrl: SITE_URL, hasCustomerLogin: true }
        )
      );
      expect(email.html).not.toContain("Download invoice (PDF)");
      expect(email.text).not.toContain("Download invoice (PDF)");
      expect(email.html).not.toContain("javascript:alert");
      expect(email.html).not.toContain("wave.example");
    }
  });

  it("uses a manual-order note when the client has no customer login", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(
        invoiceOrder({ channel: "manual", paymentStatus: "unpaid" }),
        { siteUrl: SITE_URL, hasCustomerLogin: false }
      )
    );
    expect(email.html).not.toContain("/account/orders/");
    expect(email.text).not.toContain("/account/orders/");
    expect(email.html).toContain("secure payment link");
    expect(email.text).toContain("secure payment link");
    expect(email.html).toContain("maimuna.gabeyre@gemprint.ca");
  });
});

describe("invoice-ready template — order discount", () => {
  it("renders a Discount line in html and text when the order has a discount", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(
        invoiceOrder({
          totals: {
            subtotal: 209,
            discount: 20.9,
            shipping: 12,
            tax: 26.01,
            total: 226.11,
          },
        }),
        { siteUrl: SITE_URL, hasCustomerLogin: true }
      )
    );
    for (const body of [email.html, email.text]) {
      expect(body).toContain("Discount");
      expect(body).toContain("-$20.90");
    }
    expect(email.html).toContain("$226.11");
    expect(email.text).toContain("$226.11");
  });

  it("omits the Discount line when the order has no discount", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(invoiceOrder(), {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
      })
    );
    expect(email.html).not.toContain("Discount");
    expect(email.text).not.toContain("Discount");
  });
});

describe("invoice-ready template — enabled payment rails in How to pay", () => {
  it("lists PayPal when enabled alongside Interac e-Transfer", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(invoiceOrder({ paymentStatus: "unpaid" }), {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        paymentMethods: [
          { id: "paypal", label: "PayPal" },
          { id: "interac", label: "Interac e-Transfer" },
        ],
      })
    );
    for (const body of [email.html, email.text]) {
      expect(body).toContain("PayPal");
      expect(body).toContain("Interac e-Transfer");
      expect(body).not.toContain("Credit card");
    }
  });

  it("omits PayPal and other disabled rails when only Interac e-Transfer is enabled", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(invoiceOrder({ paymentStatus: "unpaid" }), {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        paymentMethods: [{ id: "interac", label: "Interac e-Transfer" }],
      })
    );
    for (const body of [email.html, email.text]) {
      expect(body).toContain("Interac e-Transfer");
      expect(body).not.toContain("PayPal");
      expect(body).not.toContain("Credit card");
    }
  });

  it("falls back to contact instructions when no online rail is enabled", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(invoiceOrder({ paymentStatus: "unpaid" }), {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        paymentMethods: [],
      })
    );
    for (const body of [email.html, email.text]) {
      expect(body).toContain("arrange payment");
      expect(body).not.toContain("PayPal");
      expect(body).not.toContain("Interac e-Transfer");
      expect(body).not.toContain("Credit card");
    }
  });
});

describe("invoice-ready template — paid variant", () => {
  it("renders the PAID badge and paid date/method with no How-to-pay box", () => {
    const order = invoiceOrder({
      paymentStatus: "paid",
      paidAt: "2026-12-22T18:30:00.000Z",
      paymentProvider: "interac",
    });
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(order, {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
      })
    );

    expect(email.subject).toContain("GEM-Invoice-0531");
    expect(email.subject).toContain("GEM-1530");
    expect(email.html).toContain("PAID");
    for (const body of [email.html, email.text]) {
      expect(body).toContain("Paid in full");
      expect(body).toContain("Interac e-Transfer");
      expect(body).toContain("$249.73");
      expect(body).toContain("Download invoice (PDF)");
    }
    expect(email.html).not.toContain("How to pay");
    expect(email.text).not.toContain("How to pay");
    expect(email.html).not.toContain("maimuna.gabeyre@gemprint.ca");
    expect(email.html).not.toContain("bearer-view-secret");
    expect(email.html).not.toContain("Expect a full refund");
  });

  it("omits the paid date when paidAt is missing instead of showing a wrong date", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(
        invoiceOrder({
          paymentStatus: "paid",
          paidAt: null,
          paymentProvider: "interac",
          updatedAt: "2026-12-29T15:00:00.000Z",
        }),
        { siteUrl: SITE_URL, hasCustomerLogin: true }
      )
    );

    expect(email.html).toContain("PAID");
    expect(email.html).toContain("Paid in full");
    expect(email.html).toContain("Method");
    expect(email.text).toContain("Method: Interac e-Transfer");
    expect(email.html).not.toContain("December 29, 2026");
    expect(email.text).not.toContain("Paid:");
  });

  it("escapes user-controlled data", () => {
    const email = buildInvoiceReadyEmail(
      buildInvoiceReadyData(
        invoiceOrder({
          paymentStatus: "unpaid",
          items: [
            {
              product: { id: 1, name: '<script>alert("x")</script> Cards' },
              quantity: 1,
              options: { optionIds: [], labels: [] },
              unitPrice: 1,
              lineTotal: 1,
              designFee: 0,
              priceSource: "catalog",
              printFile: null,
            },
          ],
          totals: { subtotal: 1, shipping: 0, tax: 0, total: 1 },
        } as unknown as Partial<Order>),
        { siteUrl: SITE_URL, hasCustomerLogin: true }
      )
    );
    expect(email.html).not.toContain("<script>alert");
    expect(email.html).toContain("&lt;script&gt;");
  });
});

describe("shipped-tracking template", () => {
  it("renders carrier, tracking number and a Track shipment link for a safe URL", () => {
    const email = buildShippedTrackingEmail(
      buildShippedTrackingData(makeOrder({ jobStatus: "shipped" }), {
        siteUrl: SITE_URL,
        hasCustomerLogin: true,
        recipientName: "Amina Okonkwo",
      })
    );

    expect(email.subject).toBe("Your order GEM-1530 has shipped");
    expect(email.html).toContain(LOGO_URL);
    expect(email.text).toContain(LOGO_URL);
    for (const body of [email.html, email.text]) {
      expect(body).toContain("GEM-1530");
      expect(body).toContain("Canada Post");
      expect(body).toContain("1234 5678 9012 3456");
      expect(body).toContain("Track shipment");
      expect(body).toContain(
        "https://www.canadapost-postescanada.ca/track/1234567890"
      );
      expect(body).toContain("$249.73");
      expect(body).toContain("https://gemprint.ca/account/orders/GEM-1530");
    }
  });

  it("shows the number as text and omits any link for unsafe/invalid URLs", () => {
    for (const trackingUrl of [
      "javascript:alert(1)",
      "data:text/html,hi",
      "not-a-url",
    ]) {
      const email = buildShippedTrackingEmail(
        buildShippedTrackingData(
          makeOrder({ jobStatus: "shipped", trackingUrl }),
          { siteUrl: SITE_URL, hasCustomerLogin: true }
        )
      );
      expect(email.html).toContain("1234 5678 9012 3456");
      expect(email.html).toContain("Canada Post");
      expect(email.html).not.toContain("Track shipment");
      expect(email.html).not.toContain("javascript:");
      expect(email.html).not.toContain("data:text/html");
      expect(email.html).not.toContain("not-a-url");
      expect(email.text).not.toContain("Track shipment");
      expect(email.text).not.toContain("javascript:");
      expect(email.html).not.toContain("We don&rsquo;t have tracking details");
      expect(email.text).not.toContain("We don't have tracking details");
    }
  });

  it("still sends when tracking fields are all empty, without a tracking card", () => {
    const email = buildShippedTrackingEmail(
      buildShippedTrackingData(
        makeOrder({
          jobStatus: "shipped",
          trackingCarrier: null,
          trackingNumber: null,
          trackingUrl: null,
        }),
        { siteUrl: SITE_URL, hasCustomerLogin: false }
      )
    );
    expect(email.subject).toBe("Your order GEM-1530 has shipped");
    expect(email.html).not.toContain("Track shipment");
    expect(email.html).not.toContain("Tracking number");
    expect(email.html).not.toContain("/account/orders/");
    expect(email.text).not.toContain("/account/orders/");
    expect(email.html).toContain("We don&rsquo;t have tracking details");
    expect(email.text).toContain("We don't have tracking details");
  });
});

describe("order-cancelled template", () => {
  it("renders the refund wording and method note for a paid Interac order", () => {
    const email = buildOrderCancelledEmail(
      buildOrderCancelledData(
        makeOrder({
          jobStatus: "cancelled",
          paymentStatus: "paid",
          paymentProvider: "interac",
          paymentGross: 249.73,
          paidAt: "2026-12-21T15:00:00.000Z",
        }),
        {
          siteUrl: SITE_URL,
          hasCustomerLogin: true,
          recipientName: "Amina Okonkwo",
        }
      )
    );

    expect(email.subject).toBe("Order GEM-1530 has been cancelled");
    expect(email.html).toContain(LOGO_URL);
    expect(email.text).toContain(LOGO_URL);
    for (const body of [email.html, email.text]) {
      expect(body).toContain("GEM-1530");
      expect(body).toContain("$249.73");
      expect(body).toContain("Your refund");
      expect(body).toContain("full refund within 5\u201310 business days");
      expect(body).toContain("Interac e-Transfers are returned");
      expect(body).toContain("https://gemprint.ca/account/orders/GEM-1530");
      expect(body).not.toContain("separate email");
      expect(body).not.toContain("the moment the refund");
    }
  });

  it("renders no-charge wording (no refund promise) for an unpaid order", () => {
    const email = buildOrderCancelledEmail(
      buildOrderCancelledData(
        makeOrder({ jobStatus: "cancelled", paymentStatus: "unpaid" }),
        { siteUrl: SITE_URL, hasCustomerLogin: false }
      )
    );
    for (const body of [email.html, email.text]) {
      expect(body).toContain("Nothing was charged");
      expect(body).not.toContain("full refund within");
      expect(body).not.toContain("Your refund");
      expect(body).not.toContain("5\u201310 business days");
    }
    expect(email.html).not.toContain("/account/orders/");
    expect(email.text).not.toContain("/account/orders/");
  });

  it("uses a card refund note for card payments", () => {
    const email = buildOrderCancelledEmail(
      buildOrderCancelledData(
        makeOrder({
          jobStatus: "cancelled",
          paymentStatus: "paid",
          paymentProvider: "stripe",
          paymentGross: 249.73,
        }),
        { siteUrl: SITE_URL, hasCustomerLogin: true }
      )
    );
    expect(email.html).toContain("card you paid with");
    expect(email.html).toContain("Credit card");
  });

  it("renders completed-refund wording for an already-refunded order", () => {
    const email = buildOrderCancelledEmail(
      buildOrderCancelledData(
        makeOrder({
          jobStatus: "cancelled",
          paymentStatus: "refunded",
          paymentProvider: "interac",
          paymentGross: 249.73,
          paidAt: "2026-12-21T15:00:00.000Z",
        }),
        {
          siteUrl: SITE_URL,
          hasCustomerLogin: true,
          recipientName: "Amina Okonkwo",
        }
      )
    );
    for (const body of [email.html, email.text]) {
      expect(body).toContain("Your refund");
      expect(body).toContain("already been refunded");
      expect(body).toContain(
        "typically appears within 5\u201310 business days"
      );
      expect(body).toContain("Refunded");
      expect(body).toContain("Interac e-Transfer");
      expect(body).not.toContain("Expect a full refund");
      expect(body).not.toContain("separate email");
    }
    expect(email.html).not.toContain("no payment was recorded");
    expect(email.text).not.toContain("no payment was recorded");
  });
});
