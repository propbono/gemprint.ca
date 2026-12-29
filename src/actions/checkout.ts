"use server";

import {
  DEFAULT_SHIPPING_PRICING,
  type OrderTotals,
  type ShippingPricing,
  computeNextOrderNumber,
  computeShipping,
  computeTotals,
} from "@/lib/checkout";
import {
  type CheckoutAddress,
  type CheckoutLine,
  checkoutPayloadSchema,
} from "@/lib/checkout-schemas";
import { getCurrentCustomer } from "@/lib/customer-auth";
import { DEFAULT_DESIGN_FEE } from "@/lib/design-service";
import { sendOrderConfirmation } from "@/lib/emails";
import { roundMoney } from "@/lib/money";
import { quoteStorefrontLine } from "@/lib/order-pricing";
import { getPricing } from "@/lib/payload-data";
import { verifyClaimToken } from "@/lib/upload-token";
import type { Customer, Order } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../payload.config";

const ORDER_NUMBER_RETRIES = 5;

type Payload = Awaited<ReturnType<typeof getPayload>>;

type NewOrderData = {
  client: number;
  channel: "site";
  jobStatus: Order["jobStatus"];
  invoiceStatus: Order["invoiceStatus"];
  paymentStatus: Order["paymentStatus"];
  items: Order["items"];
  billingAddress: number;
  shippingAddress: number | null;
  totals: Order["totals"];
  notes?: string | null;
};

type QuotedLine = {
  line: CheckoutLine;
  /** Print price for this line's quantity (never includes the design fee). */
  unitPrice: number;
  /** Flat "Design it for me" fee for this line (0 when not chosen). */
  designFee: number;
  productId: number;
  productName: string;
  optionLabels: string[];
  printFileId: number | null;
  surcharge: number;
};

export type PlaceOrderResult =
  | { ok: true; orderId: number; orderNumber: string; totals: OrderTotals }
  | { ok: false; error: string; code?: "email_unverified" };

type PlaceOrderCustomer =
  | { ok: true; clientId: number; customerId: number }
  | { ok: false; error: string; code?: "email_unverified" };

/**
 * Resolves the signed-in customer for site order placement. Anonymous
 * visitors, customers without a `client`, and unverified customers are all
 * refused here with a clear message before any order work happens. New
 * self-signups start unverified; pre-existing and operator-created customers
 * are verified (the migration backfills `email_verified = true`), so this gate
 * never locks them out. Manual/admin order creation is unaffected.
 */
async function resolvePlaceOrderCustomer(): Promise<PlaceOrderCustomer> {
  const customer: Customer | null = await getCurrentCustomer();
  if (!customer || customer.client == null) {
    return { ok: false, error: "Please sign in to place an order." };
  }
  const clientId =
    typeof customer.client === "number" ? customer.client : customer.client.id;
  if (customer.emailVerified !== true) {
    return {
      ok: false,
      code: "email_unverified",
      error:
        "Please verify your email address before placing an order. We sent you a verification link — check your inbox, or resend it below.",
    };
  }
  return { ok: true, clientId, customerId: customer.id };
}

/**
 * `placeOrder` only creates the order (`jobStatus: "quote"`, `paymentStatus:
 * "unpaid"`). Starting a payment is a separate step owned by
 * `src/actions/payment.ts` (`startPayment`), which resolves the chosen rail
 * from the registry and calls `provider.start` with the server-computed order
 * totals; automatic rails return a redirect URL and manual rails redirect to
 * the confirmation page, which renders the instructions. Adding a rail =
 * one provider file + one registry entry + env vars (manual rails also need an
 * operator-confirmation hook) — this action and the order lifecycle stay
 * untouched.
 */

/**
 * Places an order from the cart. The client sends only ids, quantities,
 * per-line ownership tokens and contact/address fields — every price is
 * re-quoted here against SinaLite, each artwork token is re-verified against
 * its stored hash, and the shipping/HST totals are computed server-side.
 */
export async function placeOrder(input: unknown): Promise<PlaceOrderResult> {
  const parsed = checkoutPayloadSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      error: "Your checkout details are incomplete or invalid.",
    };
  }

  const customerCheck = await resolvePlaceOrderCustomer();
  if (!customerCheck.ok) {
    return {
      ok: false,
      error: customerCheck.error,
      code: customerCheck.code,
    };
  }
  const { clientId, customerId } = customerCheck;

  try {
    const payload = await getPayload({ config });

    const quoted = await quoteCheckoutLines(
      payload,
      parsed.data.lines,
      clientId
    );
    if (!quoted.ok) {
      return { ok: false, error: quoted.error };
    }
    const quotedLines = quoted.lines;

    // Design-service fees are part of the taxable subtotal (HST applies to
    // subtotal + shipping), computed from the category record in the re-quote.
    const subtotal = roundMoney(
      quotedLines.reduce(
        (sum, entry) => sum + entry.unitPrice + entry.designFee,
        0
      )
    );

    const pricing = await getPricing();
    const deliveryMethod = parsed.data.deliveryMethod;

    const shipping = resolveShipping({
      deliveryMethod,
      shippingAddress: parsed.data.shippingAddress,
      pricing: pricing ?? DEFAULT_SHIPPING_PRICING,
      subtotal,
      surcharges: quotedLines.map((entry) => entry.surcharge),
    });
    if (!shipping.ok) {
      return { ok: false, error: shipping.error };
    }

    const totals = computeTotals(subtotal, shipping.rate);

    await payload.update({
      collection: "customers",
      id: customerId,
      overrideAccess: true,
      data: {
        name: parsed.data.contact.name,
        phone: parsed.data.contact.phone || undefined,
      },
    });

    let shippingAddressId: number | null = null;
    if (deliveryMethod === "shipping" && parsed.data.shippingAddress) {
      shippingAddressId = await findOrCreateAddress(
        payload,
        clientId,
        parsed.data.shippingAddress,
        "shipping"
      );
    }

    const billing = parsed.data.billingSameAsShipping
      ? parsed.data.shippingAddress
      : parsed.data.billingAddress;
    if (!billing) {
      return { ok: false, error: "Billing address is required." };
    }
    const billingAddressId = await findOrCreateAddress(
      payload,
      clientId,
      billing,
      "billing"
    );

    const notes = buildOrderNotes(deliveryMethod, quotedLines);

    // `unitPrice`/`lineTotal` stay the PRINT price; the design-service fee is
    // stored separately on the item so the Wave invoice bills the sum of
    // `designFee` as its own "Design service" line. `totals.subtotal`
    // includes it, so subtotal = sum(lineTotal) + sum(designFee).
    const items: Order["items"] = quotedLines.map((entry) => ({
      product: entry.productId,
      quantity: entry.line.quantity,
      options: {
        optionIds: entry.line.optionIds,
        labels: entry.optionLabels,
        ...(entry.line.artworkEmailRequired === true
          ? { artworkEmailRequired: true }
          : {}),
      },
      unitPrice: roundMoney(entry.unitPrice / entry.line.quantity),
      lineTotal: roundMoney(entry.unitPrice),
      designFee: roundMoney(entry.designFee),
      priceSource: "catalog",
      printFile: entry.printFileId,
    }));

    const order = await createOrderWithUniqueNumber(payload, {
      client: clientId,
      channel: "site",
      jobStatus: "quote",
      invoiceStatus: "none",
      paymentStatus: "unpaid",
      items,
      billingAddress: billingAddressId,
      shippingAddress: shippingAddressId,
      totals,
      notes,
    });

    // Customer order confirmation: site orders only — this action is the only
    // site-order creation path, and manual admin orders never auto-send a
    // confirmation. Fire-safe: the notifier never throws and the send is
    // bounded by its own timeout, so an email problem cannot fail checkout.
    try {
      await sendOrderConfirmation(payload, {
        id: order.id,
        orderNumber: order.orderNumber,
        client: clientId,
        channel: "site",
        jobStatus: "quote",
        invoiceStatus: "none",
        paymentStatus: "unpaid",
        items,
        billingAddress: billingAddressId,
        shippingAddress: shippingAddressId,
        totals,
        notes: notes ?? null,
      } as unknown as Order);
    } catch {
      // Advisory only — never fail the order because of an email.
    }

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

/** Pickup is free; shipping is computed from the address's postal band. */
function resolveShipping(input: {
  deliveryMethod: "shipping" | "pickup";
  shippingAddress?: CheckoutAddress;
  pricing: ShippingPricing;
  subtotal: number;
  surcharges: number[];
}): { ok: true; rate: number } | { ok: false; error: string } {
  if (input.deliveryMethod === "pickup") {
    return { ok: true, rate: 0 };
  }
  if (!input.shippingAddress) {
    return { ok: false, error: "Please enter a shipping address." };
  }
  const shipping = computeShipping({
    pricing: input.pricing,
    subtotal: input.subtotal,
    surcharges: input.surcharges,
    postalCode: input.shippingAddress.postalCode,
  });
  if (!shipping.ok) {
    return {
      ok: false,
      error: "Please enter a valid Canadian postal code.",
    };
  }
  return { ok: true, rate: shipping.rate };
}

/** Per-item notes plus pickup and oversized-artwork markers, when present. */
function buildOrderNotes(
  deliveryMethod: "shipping" | "pickup",
  quotedLines: QuotedLine[]
): string | undefined {
  const pickupNote = deliveryMethod === "pickup" ? "Pickup in Toronto." : null;
  const lineNotes = quotedLines.flatMap((entry) => {
    const productLine = `${entry.productName} (x${entry.line.quantity})`;
    const notes: string[] = [];
    const customerNote = entry.line.notes?.trim();
    if (customerNote) {
      notes.push(`${productLine}: ${customerNote}`);
    }
    if (entry.line.artworkEmailRequired === true) {
      notes.push(
        `${productLine}: artwork to be emailed — file exceeded 64 MB upload limit.`
      );
    }
    return notes;
  });
  const notes = [pickupNote, ...lineNotes]
    .filter((entry): entry is string => Boolean(entry))
    .join("\n");
  return notes.length > 0 ? notes : undefined;
}

async function quoteCheckoutLines(
  payload: Payload,
  lines: CheckoutLine[],
  clientId: number
): Promise<{ ok: true; lines: QuotedLine[] } | { ok: false; error: string }> {
  const quoted: QuotedLine[] = [];
  for (const line of lines) {
    const quote = await quoteStorefrontLine(line);
    if (!quote.ok) {
      return { ok: false, error: quote.error };
    }

    let printFileId: number | null = null;
    if (line.printFileId != null) {
      const claim = await verifyPrintFileClaim(
        payload,
        line.printFileId,
        line.uploadToken,
        clientId
      );
      if (!claim.ok) {
        return { ok: false, error: claim.error };
      }
      printFileId = claim.printFileId;
    }

    // Every line must have artwork attached, "Design it for me" chosen, or the
    // explicit over-64-MB email marker. Never silently create an order missing
    // artwork.
    if (
      printFileId == null &&
      line.designService !== true &&
      line.artworkEmailRequired !== true
    ) {
      return {
        ok: false,
        error:
          "Artwork is required for every item — attach a file, choose Design it for me, or email oversized artwork after ordering.",
      };
    }

    // Only the boolean choice is taken from the client; the fee itself is
    // resolved server-side from the category record in `quoteStorefrontLine`.
    const designFee =
      line.designService === true ? (quote.designFee ?? DEFAULT_DESIGN_FEE) : 0;

    quoted.push({
      line,
      unitPrice: quote.unitPrice,
      designFee,
      productId: quote.product.id,
      productName: quote.product.name,
      optionLabels: quote.optionLabels,
      printFileId,
      surcharge: quote.product.shippingSurcharge ?? 0,
    });
  }
  return { ok: true, lines: quoted };
}

/**
 * Looks up a print-file by id and verifies ownership either through the cart
 * line's upload token against the stored claim hash, OR because the database
 * proves the file is already attached to an order belonging to this customer's
 * client (a reorder reusing their own prior artwork). Client-supplied order
 * numbers/tokens are never trusted. Returns a clear error (never a silent drop)
 * when the file is missing or neither ownership proof holds.
 */
async function verifyPrintFileClaim(
  payload: Payload,
  printFileId: number,
  uploadToken: string | null | undefined,
  clientId: number
): Promise<{ ok: true; printFileId: number } | { ok: false; error: string }> {
  const printFile = await payload
    .findByID({
      collection: "print-files",
      id: printFileId,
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

  const storedClaim =
    typeof printFile.claimToken === "string" ? printFile.claimToken : null;
  const suppliedToken = typeof uploadToken === "string" ? uploadToken : null;
  const tokenMatches =
    storedClaim !== null &&
    suppliedToken !== null &&
    verifyClaimToken(suppliedToken, storedClaim);

  const ownsFile =
    tokenMatches ||
    (await printFileIsOnClientOrder(payload, printFileId, clientId));
  if (!ownsFile) {
    return {
      ok: false,
      error:
        "An attached artwork file could not be verified — please re-upload it.",
    };
  }

  return { ok: true, printFileId: printFile.id };
}

/** DB proof: this print-file is attached to an order for the customer's client. */
async function printFileIsOnClientOrder(
  payload: Payload,
  printFileId: number,
  clientId: number
): Promise<boolean> {
  try {
    const existing = await payload.find({
      collection: "orders",
      where: {
        client: { equals: clientId },
        "items.printFile": { equals: printFileId },
      },
      limit: 1,
      depth: 0,
      overrideAccess: true,
    });
    return existing.docs.length > 0;
  } catch {
    return false;
  }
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
  for (let attempt = 0; attempt < ORDER_NUMBER_RETRIES; attempt += 1) {
    const existing = await payload.find({
      collection: "orders",
      where: { orderNumber: { like: "GEM-%" } },
      select: { orderNumber: true },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    });
    const orderNumber = computeNextOrderNumber(
      existing.docs
        .map((doc) => doc.orderNumber)
        .filter((value): value is string => typeof value === "string")
    );

    try {
      const created = await payload.create({
        collection: "orders",
        overrideAccess: true,
        data: { ...data, orderNumber },
      });
      return {
        id: created.id,
        orderNumber: created.orderNumber ?? orderNumber,
      };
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
