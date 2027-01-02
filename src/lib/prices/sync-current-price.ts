import type { Payload } from "payload";
import { fetchSinaLitePrice } from "../sinalite";
import {
  type OptionGroupLike,
  type ResolvedOptionLabel,
  derivePriceRowLabels,
  rowOptionIds,
} from "./storefront-prices";

type PriceRowDoc = {
  id: number | string;
  product?: unknown;
  key?: string | null;
  optionIds?: unknown;
  priceOverride?: number | null;
  markupOverride?: number | null;
};

type ProductDoc = {
  id: number | string;
  name?: string | null;
  sinaLiteProductId?: string | null;
  optionGroups?: unknown;
};

function numericId(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isInteger(parsed)) return parsed;
  }
  if (value && typeof value === "object" && "id" in value) {
    return numericId((value as { id?: unknown }).id);
  }
  return null;
}

export type SyncCurrentPriceResult =
  | {
      ok: true;
      basePrice: number;
      fetchedAt: string;
      optionLabels: ResolvedOptionLabel[];
      displayLabel: string | null;
      productName: string | null;
      priceOverride: number | null;
      markupOverride: number | null;
    }
  | { ok: false; status: number; message: string };

type SyncContext = {
  row: PriceRowDoc;
  product: ProductDoc;
  sku: string;
  optionIds: number[];
};

async function loadSyncContext(args: {
  payload: Payload;
  rowId: number;
}): Promise<SyncContext | { ok: false; status: number; message: string }> {
  const row = (await args.payload
    .findByID({
      collection: "product-prices",
      id: args.rowId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null)) as PriceRowDoc | null | undefined;
  if (!row) {
    return { ok: false, status: 404, message: "Price row not found" };
  }

  const productId = numericId(row.product);
  if (productId == null) {
    return { ok: false, status: 400, message: "Price row has no product" };
  }
  const product = (await args.payload
    .findByID({
      collection: "products",
      id: productId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null)) as ProductDoc | null | undefined;
  const sku =
    typeof product?.sinaLiteProductId === "string"
      ? product.sinaLiteProductId.trim()
      : "";
  if (!product || sku === "") {
    return {
      ok: false,
      status: 404,
      message: "Product not found or has no SinaLite SKU",
    };
  }

  const optionIds = rowOptionIds(row);
  if (optionIds.length === 0) {
    return {
      ok: false,
      status: 400,
      message: "This price row has no option ids to quote",
    };
  }
  return { row, product, sku, optionIds };
}

function nullablePositive(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function nullableFinite(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * Re-quote one stored price row's combination from SinaLite and write the
 * fresh wholesale `basePrice` + labels back to the row. Operator `priceOverride`
 * and `markupOverride` are never touched.
 */
export async function syncProductPriceRow(args: {
  payload: Payload;
  rowId: number;
  fetchPrice?: typeof fetchSinaLitePrice;
  now?: Date;
}): Promise<SyncCurrentPriceResult> {
  const context = await loadSyncContext({
    payload: args.payload,
    rowId: args.rowId,
  });
  if (!("row" in context)) return context;
  const { row, product, sku, optionIds } = context;

  const fetchPrice = args.fetchPrice ?? fetchSinaLitePrice;
  const livePrice = await fetchPrice(sku, optionIds);
  if (livePrice == null || !Number.isFinite(livePrice)) {
    return {
      ok: false,
      status: 422,
      message: "SinaLite could not price this combination right now",
    };
  }

  const now = args.now ?? new Date();
  const fetchedAt = now.toISOString();
  const basePrice = Math.round(livePrice * 100) / 100;
  const labels = derivePriceRowLabels(
    {
      name: product.name ?? null,
      optionGroups: Array.isArray(product.optionGroups)
        ? (product.optionGroups as OptionGroupLike[])
        : null,
    },
    optionIds,
    row.key ?? null
  );

  await args.payload.update({
    collection: "product-prices",
    id: row.id,
    data: {
      optionIds,
      basePrice,
      fetchedAt,
      optionLabels: labels.optionLabels,
      displayLabel: labels.displayLabel,
      productName: labels.productName,
    },
    depth: 0,
    overrideAccess: true,
  });

  return {
    ok: true,
    basePrice,
    fetchedAt,
    optionLabels: labels.optionLabels,
    displayLabel: labels.displayLabel,
    productName: labels.productName,
    priceOverride: nullableFinite(row.priceOverride),
    markupOverride: nullablePositive(row.markupOverride),
  };
}
