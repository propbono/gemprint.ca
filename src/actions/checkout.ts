"use server";

import {
  type CheckoutAddress,
  type CheckoutLine,
  type OrderTotals,
  checkoutPayloadSchema,
  computeNextOrderNumber,
  computeShipping,
  computeTotals,
  roundMoney,
} from "@/lib/checkout";
import { getCurrentCustomer } from "@/lib/customer-auth";
import { quoteStorefrontLine } from "@/lib/order-pricing";
import { getPricing } from "@/lib/payload-data";
import type { Order } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../payload.config";

const ORDER_NUMBER_RETRIES = 5;

type Payload = Awaited<ReturnType<typeof getPayload>>;

type NewOrderData = {
  client: number;
  channel: "site";
  jobStatus: Order["jobStatus"];
  invoiceStatus: Order["invoiceStatus"];
  items: Order["items"];
  billingAddress: number;
  shippingAddress: number;
  totals: Order["totals"];
  notes?: string | null;
};

type QuotedLine = {
  line: CheckoutLine;
  unitPrice: number;
  productId: number;
  productName: string;
  optionLabels: string[];
  printFileId: number | null;
  surcharge: number;
};

export type PlaceOrderResult =
  | { ok: true; orderId: number; orderNumber: string; totals: OrderTotals }
  | { ok: false; error: string };

const DEFAULT_SHIPPING = {
  shippingFlatRateGTA: 20,
  shippingFlatRateOntario: 25,
  freeShippingThreshold: 250,
};

/**
 * Places an order from the cart. The client sends only ids + quantities +
 * contact/address fields — every price is re-quoted here against SinaLite and
 * the shipping/HST totals are computed server-side.
 */
export async function placeOrder(input: unknown): Promise<PlaceOrderResult> {
  const parsed = checkoutPayloadSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Your checkout details are incomplete or invalid.",
    };
  }

  const customer = await getCurrentCustomer();
  if (!customer || customer.client == null) {
    return { ok: false, error: "Please sign in to place an order." };
  }
  const clientId =
    typeof customer.client === "number" ? customer.client : customer.client.id;

  try {
    const payload = await getPayload({ config });

    const quoted = await quoteCheckoutLines(payload, parsed.data.lines);
    if (!quoted.ok) {
      return { ok: false, error: quoted.error };
    }
    const quotedLines = quoted.lines;

    const subtotal = roundMoney(
      quotedLines.reduce((sum, entry) => sum + entry.unitPrice, 0)
    );

    const pricing = await getPricing();
    const shipping = computeShipping({
      pricing: pricing ?? DEFAULT_SHIPPING,
      subtotal,
      surcharges: quotedLines.map((entry) => entry.surcharge),
      postalCode: parsed.data.shippingAddress.postalCode,
    });
    if (!shipping.ok) {
      return {
        ok: false,
        error:
          shipping.reason === "outside-ontario"
            ? "We do not ship outside Ontario yet — please contact us for a shipping quote."
            : "Please enter a valid Ontario postal code.",
      };
    }

    const totals = computeTotals(subtotal, shipping.rate);

    await payload.update({
      collection: "customers",
      id: customer.id,
      overrideAccess: true,
      data: {
        name: parsed.data.contact.name,
        phone: parsed.data.contact.phone || undefined,
      },
    });

    const shippingAddressId = await findOrCreateAddress(
      payload,
      clientId,
      parsed.data.shippingAddress,
      "shipping"
    );
    let billingAddressId = shippingAddressId;
    if (!parsed.data.billingSameAsShipping) {
      const billing = parsed.data.billingAddress;
      if (!billing) {
        return { ok: false, error: "Billing address is required." };
      }
      billingAddressId = await findOrCreateAddress(
        payload,
        clientId,
        billing,
        "billing"
      );
    }

    const notes = quotedLines
      .filter((entry) => entry.line.notes && entry.line.notes.trim().length > 0)
      .map(
        (entry) =>
          `${entry.productName} (x${entry.line.quantity}): ${entry.line.notes?.trim()}`
      )
      .join("\n");

    const items: Order["items"] = quotedLines.map((entry) => ({
      product: entry.productId,
      quantity: entry.line.quantity,
      options: { optionIds: entry.line.optionIds, labels: entry.optionLabels },
      unitPrice: roundMoney(entry.unitPrice / entry.line.quantity),
      lineTotal: roundMoney(entry.unitPrice),
      priceSource: "catalog",
      printFile: entry.printFileId,
    }));

    const order = await createOrderWithUniqueNumber(payload, {
      client: clientId,
      channel: "site",
      jobStatus: "quote",
      invoiceStatus: "none",
      items,
      billingAddress: billingAddressId,
      shippingAddress: shippingAddressId,
      totals,
      notes: notes.length > 0 ? notes : undefined,
    });

    return {
      ok: true,
      orderId: order.id,
      orderNumber: order.orderNumber,
      totals,
    };
  } catch {
    return {
      ok: false,
      error: "We could not place your order right now — please try again.",
    };
  }
}

async function quoteCheckoutLines(
  payload: Payload,
  lines: CheckoutLine[]
): Promise<{ ok: true; lines: QuotedLine[] } | { ok: false; error: string }> {
  const quoted: QuotedLine[] = [];
  for (const line of lines) {
    const quote = await quoteStorefrontLine(line);
    if (!quote.ok) {
      return { ok: false, error: quote.error };
    }

    let printFileId: number | null = null;
    if (line.printFileId != null) {
      const printFile = await payload
        .findByID({
          collection: "print-files",
          id: line.printFileId,
          depth: 0,
          overrideAccess: true,
          disableErrors: true,
        })
        .catch(() => null);
      if (!printFile) {
        return {
          ok: false,
          error:
            "An attached artwork file could not be found — please re-upload it.",
        };
      }
      printFileId = printFile.id;
    }

    quoted.push({
      line,
      unitPrice: quote.unitPrice,
      productId: quote.product.id,
      productName: quote.product.name,
      optionLabels: quote.optionLabels,
      printFileId,
      surcharge: quote.product.shippingSurcharge ?? 0,
    });
  }
  return { ok: true, lines: quoted };
}

async function findOrCreateAddress(
  payload: Payload,
  clientId: number,
  input: CheckoutAddress,
  label: "shipping" | "billing"
): Promise<number> {
  const line2 = input.line2?.trim() || undefined;
  const existing = await payload.find({
    collection: "addresses",
    where: {
      client: { equals: clientId },
      label: { equals: label },
      recipient: { equals: input.recipient },
      line1: { equals: input.line1 },
      city: { equals: input.city },
      postalCode: { equals: input.postalCode },
      ...(line2
        ? { line2: { equals: line2 } }
        : {
            or: [{ line2: { exists: false } }, { line2: { equals: "" } }],
          }),
    },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  });
  if (existing.docs[0]) {
    return existing.docs[0].id;
  }

  const created = await payload.create({
    collection: "addresses",
    overrideAccess: true,
    data: {
      client: clientId,
      label,
      recipient: input.recipient,
      line1: input.line1,
      line2,
      city: input.city,
      province: input.province,
      postalCode: input.postalCode,
      country: input.country,
    },
  });
  return created.id;
}

async function createOrderWithUniqueNumber(
  payload: Payload,
  data: NewOrderData
): Promise<{ id: number; orderNumber: string }> {
  const year = new Date().getFullYear();
  for (let attempt = 0; attempt < ORDER_NUMBER_RETRIES; attempt += 1) {
    const existing = await payload.find({
      collection: "orders",
      where: { orderNumber: { like: `GP-${year}-%` } },
      select: { orderNumber: true },
      limit: 10000,
      depth: 0,
      overrideAccess: true,
    });
    const orderNumber = computeNextOrderNumber(
      existing.docs.map((doc) => doc.orderNumber),
      year
    );

    try {
      const created = await payload.create({
        collection: "orders",
        overrideAccess: true,
        data: { ...data, orderNumber },
      });
      return { id: created.id, orderNumber: created.orderNumber };
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
    }
  }
  throw new Error("Could not allocate a unique order number.");
}

function isUniqueViolation(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /duplicate key|unique constraint|already exists/i.test(message);
}
