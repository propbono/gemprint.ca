"use server";

import {
  type ReorderActionResult,
  type ReorderProductSource,
  buildReorderTemplates,
  orderItemProductId,
} from "@/lib/reorder";
import { getCurrentCustomer, getMyOrderByNumber } from "@/lib/customer-auth";
import { isStorefrontEnabled } from "@/lib/storefront";
import type { Product } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../payload.config";

function toReorderProduct(product: Product): ReorderProductSource {
  const category = product.category;
  const categorySlug =
    category && typeof category === "object" ? (category.slug ?? null) : null;
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    sinaLiteProductId: product.sinaLiteProductId,
    paperFinish: product.paperFinish ?? null,
    image: product.image ?? null,
    shippingSurcharge: product.shippingSurcharge ?? null,
    minQuantity: product.minQuantity ?? null,
    maxQuantity: product.maxQuantity ?? null,
    markup: product.markup ?? null,
    optionGroups: (product.optionGroups ?? []).map((group) => ({
      group: group.group,
      label: group.label ?? null,
      values: (group.values ?? []).map((option) => ({
        optionId: option.optionId,
        value: option.value,
      })),
    })),
    categorySlug,
    active: product.active ?? null,
  };
}

/**
 * Rebuilds cart-line templates for "Order again" from live catalogue records.
 *
 * Ownership is checked exactly like the account page: the signed-in customer
 * and their own order number. Another customer's order (or a missing one)
 * returns the same "Order not found" error, and no product data is read.
 * Prices are never read from the order — the client re-quotes every line
 * through `/api/storefront/price`.
 */
export async function buildReorderLines(
  orderNumber: string
): Promise<ReorderActionResult> {
  if (!isStorefrontEnabled()) {
    return { ok: false, error: "Ordering is currently unavailable." };
  }
  if (typeof orderNumber !== "string" || orderNumber.trim().length === 0) {
    return { ok: false, error: "Order not found." };
  }

  const customer = await getCurrentCustomer();
  if (!customer) {
    return { ok: false, error: "Sign in to order again." };
  }

  const order = await getMyOrderByNumber(customer, orderNumber);
  if (!order) {
    return { ok: false, error: "Order not found." };
  }

  try {
    const payload = await getPayload({ config });
    const productIds = [
      ...new Set(
        order.items
          .map((item) => orderItemProductId(item.product))
          .filter((id): id is number => id != null)
      ),
    ];

    let products: Product[] = [];
    if (productIds.length > 0) {
      const result = await payload.find({
        collection: "products",
        where: { id: { in: productIds }, active: { equals: true } },
        depth: 1,
        pagination: false,
        overrideAccess: true,
      });
      products = result.docs;
    }

    const built = buildReorderTemplates(
      order.items,
      products.map(toReorderProduct)
    );
    return { ok: true, ...built };
  } catch {
    return {
      ok: false,
      error: "We could not rebuild your order right now — please try again.",
    };
  }
}
