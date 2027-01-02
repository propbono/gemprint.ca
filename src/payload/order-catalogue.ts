/**
 * Build the ONE compact catalogue snapshot the manual-order admin form loads
 * on mount (`GET /api/orders/order-catalogue`).
 *
 * It answers the whole Category -> Product -> option groups -> quantity
 * cascade plus client-side price preview and the operator-attachable artwork
 * list from a handful of queries, never N+1:
 *   1. product-categories (all)
 *   2. active products (all)
 *   3. print-files (all, id + displayName only)
 *   4. product-prices rows for those products (`product in ids`)
 *   5. the `pricing` global (defaultMarkup)
 *
 * Pricing math stays in `src/lib/order-items.ts` / `storefront-prices.ts`; this
 * module only shapes database rows into the compact snapshot.
 */

import type {
  CatalogueSnapshot,
  SnapshotPriceRow,
  SnapshotPrintFile,
} from "@/lib/order-items";
import { rowOptionIds } from "@/lib/prices/storefront-prices";
import { DEFAULT_MARKUP } from "@/lib/storefront";
import type { Payload } from "payload";

type RawCategory = {
  id: number | string;
  name?: string | null;
  slug?: string | null;
  designFee?: number | null;
};

type RawOptionValue = {
  optionId?: number | string | null;
  value?: string | null;
};

type RawOptionGroup = {
  group?: string | null;
  label?: string | null;
  values?: RawOptionValue[] | null;
};

type RawProduct = {
  id: number | string;
  name?: string | null;
  slug?: string | null;
  category?: number | string | { id?: number | string } | null;
  optionGroups?: RawOptionGroup[] | null;
  markup?: number | null;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  basePrice?: number | null;
  active?: boolean | null;
};

type RawPriceRow = {
  product?: number | string | { id?: number | string } | null;
  optionIds?: unknown;
  key?: string | null;
  basePrice?: number | null;
  markupOverride?: number | null;
  priceOverride?: number | null;
};

type RawPrintFile = {
  id: number | string;
  displayName?: string | null;
};

function numericId(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  if (value && typeof value === "object" && "id" in value) {
    return numericId((value as { id?: unknown }).id);
  }
  return null;
}

function normalizeOptionGroups(
  groups: RawOptionGroup[] | null | undefined
): CatalogueSnapshot["products"][number]["optionGroups"] {
  return (groups ?? [])
    .filter((group) => typeof group?.group === "string" && group.group !== "")
    .map((group) => ({
      group: String(group.group),
      label: group.label ?? null,
      values: (group.values ?? [])
        .map((option) => ({
          optionId: Number(option?.optionId),
          value: String(option?.value ?? ""),
        }))
        .filter(
          (option) =>
            Number.isInteger(option.optionId) && option.value.trim() !== ""
        ),
    }));
}

function normalizePriceRow(row: RawPriceRow): SnapshotPriceRow {
  return {
    optionIds: rowOptionIds({
      optionIds: row.optionIds,
      key: row.key ?? null,
      basePrice: row.basePrice ?? null,
      priceOverride: row.priceOverride ?? null,
    }),
    basePrice: row.basePrice ?? null,
    markupOverride: row.markupOverride ?? null,
    priceOverride: row.priceOverride ?? null,
  };
}

export async function buildOrderCatalogue(
  payload: Payload
): Promise<CatalogueSnapshot> {
  const [categoriesResult, productsResult, printFilesResult] =
    await Promise.all([
      payload.find({
        collection: "product-categories",
        depth: 0,
        pagination: false,
        sort: "name",
        overrideAccess: true,
      }),
      payload.find({
        collection: "products",
        where: { active: { equals: true } },
        depth: 0,
        pagination: false,
        sort: "name",
        overrideAccess: true,
      }),
      payload.find({
        collection: "print-files",
        depth: 0,
        pagination: false,
        sort: "-createdAt",
        overrideAccess: true,
      }),
    ]);

  const categories = (categoriesResult.docs as unknown as RawCategory[]).map(
    (category) => ({
      id: Number(category.id),
      name: String(category.name ?? ""),
      slug: String(category.slug ?? ""),
      designFee:
        typeof category.designFee === "number" ? category.designFee : null,
    })
  );

  const products = (productsResult.docs as unknown as RawProduct[])
    .filter((product) => product.active !== false)
    .map((product) => ({
      id: Number(product.id),
      name: String(product.name ?? ""),
      slug: String(product.slug ?? ""),
      categoryId: numericId(product.category),
      optionGroups: normalizeOptionGroups(product.optionGroups),
      markup: typeof product.markup === "number" ? product.markup : null,
      minQuantity:
        typeof product.minQuantity === "number" ? product.minQuantity : null,
      maxQuantity:
        typeof product.maxQuantity === "number" ? product.maxQuantity : null,
      basePrice:
        typeof product.basePrice === "number" ? product.basePrice : null,
    }));

  const productIds = products.map((product) => product.id);
  const [pricesResult, pricing] = await Promise.all([
    productIds.length > 0
      ? payload.find({
          collection: "product-prices",
          where: { product: { in: productIds } },
          depth: 0,
          pagination: false,
          overrideAccess: true,
        })
      : Promise.resolve({ docs: [] }),
    payload
      .findGlobal({ slug: "pricing", depth: 0, overrideAccess: true })
      .catch(() => null),
  ]);

  const prices: Record<string, SnapshotPriceRow[]> = {};
  for (const row of pricesResult.docs as unknown as RawPriceRow[]) {
    const productId = numericId(row.product);
    if (productId == null) continue;
    const key = String(productId);
    const rows = prices[key] ?? [];
    rows.push(normalizePriceRow(row));
    prices[key] = rows;
  }

  const defaultMarkup =
    pricing &&
    typeof pricing === "object" &&
    typeof (pricing as { defaultMarkup?: unknown }).defaultMarkup === "number"
      ? (pricing as { defaultMarkup: number }).defaultMarkup
      : DEFAULT_MARKUP;

  const printFiles: SnapshotPrintFile[] = (
    printFilesResult.docs as unknown as RawPrintFile[]
  ).map((file) => ({
    id: Number(file.id),
    displayName: String(file.displayName ?? `print file #${file.id}`),
  }));

  return {
    categories,
    products,
    prices,
    defaultMarkup,
    printFiles,
  };
}
