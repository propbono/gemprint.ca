import type { Address, Order, PrintFile, Product } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../payload.config";

/**
 * Restricted order fields for the customer-facing order detail page.
 *
 * The order passed in MUST already have been ownership-checked (a customer's
 * own order via `getMyOrderByNumber`). Only after that check do we read the
 * fields whose collection/field access is operator-only: the shipping address,
 * item product names and attached artwork display names. Operator-only fields
 * such as `notes` are deliberately never returned to the customer view.
 * Nothing else (no print-file storage keys/claim tokens, no Wave operator
 * links) leaves this module.
 */
export type OrderRestrictedDetails = {
  shippingAddress: Address | null;
  productNames: Map<number, string>;
  artworkFileNames: Map<number, string>;
};

function emptyDetails(): OrderRestrictedDetails {
  return {
    shippingAddress: null,
    productNames: new Map(),
    artworkFileNames: new Map(),
  };
}

function collectProductNames(items: Order["items"]): Map<number, string> {
  const names = new Map<number, string>();
  for (const item of items) {
    const product = item.product;
    if (!product || typeof product !== "object") continue;
    const typed = product as Product;
    if (typeof typed.name === "string" && typed.name.trim().length > 0) {
      names.set(typed.id, typed.name);
    }
  }
  return names;
}

function collectArtworkNames(items: Order["items"]): Map<number, string> {
  const names = new Map<number, string>();
  for (const item of items) {
    const printFile = item.printFile;
    if (!printFile || typeof printFile !== "object") continue;
    const typed = printFile as PrintFile;
    if (
      typeof typed.displayName === "string" &&
      typed.displayName.trim().length > 0
    ) {
      names.set(typed.id, typed.displayName);
    }
  }
  return names;
}

function shippingAddressOf(value: Order["shippingAddress"]): Address | null {
  return value && typeof value === "object" ? (value as Address) : null;
}

export async function getOrderRestrictedDetails(
  order: Order
): Promise<OrderRestrictedDetails> {
  try {
    const payload = await getPayload({ config });
    const full = await payload.findByID({
      collection: "orders",
      id: order.id,
      depth: 1,
      overrideAccess: true,
      disableErrors: true,
    });
    if (!full) return emptyDetails();

    const items = full.items ?? [];
    return {
      shippingAddress: shippingAddressOf(full.shippingAddress),
      productNames: collectProductNames(items),
      artworkFileNames: collectArtworkNames(items),
    };
  } catch {
    return emptyDetails();
  }
}
