"use server";

import { getCurrentCustomer, getMyOrder } from "@/lib/customer-auth";
import { getPaymentProvider } from "@/lib/payments/registry";
import type { PaymentOrder } from "@/lib/payments/types";
import { previewDeploymentOrigins } from "@/lib/site-url";
import type { Order } from "@/payload-types";

/**
 * Start a payment for a just-placed order. The chosen rail is resolved from
 * the registry (never from client input beyond the provider id), the order is
 * re-read scoped to the signed-in customer (so no one can start a payment for
 * someone else's order id), and `provider.start` builds the gateway session
 * from the server-computed order totals. Automatic rails return a redirect URL
 * for the browser to follow; manual rails record the rail on the order and
 * send the customer to the confirmation page, which renders the instructions.
 */

export type StartPaymentResult =
  | { ok: true; redirectTo: string }
  | { ok: false; error: string };

export async function startPayment(input: {
  orderId: number;
  providerId: string;
}): Promise<StartPaymentResult> {
  const provider = getPaymentProvider(input.providerId);
  if (!provider?.enabled()) {
    return { ok: false, error: "That payment method is unavailable." };
  }

  const customer = await getCurrentCustomer();
  if (!customer) {
    return { ok: false, error: "Please sign in to pay for your order." };
  }

  const order = await getMyOrder(customer, input.orderId);
  if (!order) {
    return { ok: false, error: "We could not find your order." };
  }

  if (order.paymentStatus === "paid") {
    return { ok: false, error: "This order has already been paid." };
  }
  if (order.paymentStatus === "refunded") {
    return { ok: false, error: "This order has been refunded." };
  }
  if (order.paymentStatus === "failed") {
    return {
      ok: false,
      error:
        "This order's payment failed — please contact us at orders@gemprint.ca to arrange payment.",
    };
  }

  const requestOrigin =
    previewDeploymentOrigins(process.env)[0] ??
    process.env.NEXT_PUBLIC_BASE_URL ??
    undefined;
  const result = await provider.start(toPaymentOrder(order), {
    requestOrigin,
  });

  if (result.kind === "redirect") {
    return { ok: true, redirectTo: result.url };
  }
  if (result.kind === "instructions") {
    // Manual rail (Interac e-Transfer): no external session — the provider has
    // recorded the rail on the order as pending and the confirmation page
    // renders the payment instructions.
    return {
      ok: true,
      redirectTo: `/checkout/confirmation?order=${encodeURIComponent(
        order.orderNumber ?? String(order.id)
      )}`,
    };
  }
  return { ok: false, error: result.message };
}

function optionLabels(options: Order["items"][number]["options"]): string[] {
  if (options && typeof options === "object" && !Array.isArray(options)) {
    const labels = (options as { labels?: unknown }).labels;
    if (Array.isArray(labels)) {
      return labels.filter(
        (label): label is string => typeof label === "string"
      );
    }
  }
  return [];
}

function productNameOf(item: Order["items"][number]): string {
  const product = item.product;
  if (product && typeof product === "object" && product.name) {
    return product.name;
  }
  return "Print product";
}

function toPaymentOrder(order: Order): PaymentOrder {
  return {
    id: order.id,
    orderNumber: order.orderNumber ?? String(order.id),
    paymentProvider: order.paymentProvider,
    paymentReference: order.paymentReference,
    updatedAt: order.updatedAt,
    totals: order.totals,
    items: order.items.map((item) => {
      const name = productNameOf(item);
      const labels = optionLabels(item.options);
      const quantity = item.quantity;
      return {
        name: labels.length > 0 ? `${name} · ${labels.join(" · ")}` : name,
        description:
          labels.length > 0
            ? `${quantity} × ${labels.join(", ")}`
            : `Quantity ${quantity}`,
        quantity,
        lineTotal: item.lineTotal ?? 0,
        designFee: item.designFee ?? 0,
      };
    }),
  };
}
