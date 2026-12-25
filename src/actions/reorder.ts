"use server";

import { getCurrentCustomer, getMyOrderByNumber } from "@/lib/customer-auth";
import {
  type ReorderActionResult,
  type ReorderProductSource,
  buildReorderTemplates,
  orderItemProductId,
} from "@/lib/reorder";
import type { Order, PrintFile, Product } from "@/payload-types";
import { getPayload } from "payload";
import config from "../../payload.config";

type OrderItem = Order["items"][number];
type OrderPrintFile = OrderItem["printFile"];

function printFileIdOf(value: OrderPrintFile): number | null {
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 ? value : null;
  }
  if (value && typeof value === "object" && "id" in value) {
    const id = (value as { id?: unknown }).id;
    if (typeof id === "number" && Number.isInteger(id) && id > 0) return id;
  }
  return null;
}

async function resolvePrintFiles(
  payload: Awaited<ReturnType<typeof getPayload>>,
  items: Order["items"]
): Promise<Order["items"]> {
  const ids = new Set<number>();
  for (const item of items) {
    const id = printFileIdOf(item.printFile);
    if (id != null) ids.add(id);
  }
  if (ids.size === 0) return items;

  const result = await payload.find({
    collection: "print-files",
    where: { id: { in: [...ids] } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  });

  const displayNames = new Map<number, string | null>();
  for (const doc of result.docs as PrintFile[]) {
    displayNames.set(
      doc.id,
      typeof doc.displayName === "string" && doc.displayName.trim().length > 0
        ? doc.displayName.trim()
        : null
    );
  }

  return items.map((item) => {
    const id = printFileIdOf(item.printFile);
    if (id == null || !displayNames.has(id)) return item;
    return {
      ...item,
      printFile: {
        id,
        displayName: displayNames.get(id) ?? null,
      } as unknown as OrderPrintFile,
    };
  });
}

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
 * Prior artwork ids/display names are resolved only after that ownership
 * check (`print-files` is operator-only, so the customer-scoped order read
 * returns bare ids). Prices are never read from the order — the client
 * re-quotes every line through `/api/storefront/price`.
 */
export async function buildReorderLines(
  orderNumber: string
): Promise<ReorderActionResult> {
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
    const items = await resolvePrintFiles(payload, order.items);
    const productIds = [
      ...new Set(
        items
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

    const built = buildReorderTemplates(items, products.map(toReorderProduct));
    return { ok: true, ...built };
  } catch {
    return {
      ok: false,
      error: "We could not rebuild your order right now — please try again.",
    };
  }
}
