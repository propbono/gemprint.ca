/**
 * Server-side price actions for the per-product admin **Prices** view.
 *
 * All writes go through Payload (so the `product-prices` hooks run: derived
 * labels `manuallyEdited`, read-cache version bump, storefront revalidation)
 * and each helper returns plain `AdminPriceRowInput` rows the client panel
 * can merge straight back into its table.
 */

import type { Payload } from "payload";
import {
  type AdminPriceRowInput,
  type OptionValueFilter,
  type PriceSetupChange,
  applyPriceSetupToRow,
  filterPriceRowsByOptionValues,
  priceSetupData,
  sortAdminPriceRows,
  toAdminPriceRowInput,
} from "./admin-price-view";

type Failure = { ok: false; status: number; message: string };

function rowList(rawDocs: unknown[]): AdminPriceRowInput[] {
  const rows: AdminPriceRowInput[] = [];
  for (const doc of rawDocs) {
    const row = toAdminPriceRowInput(doc);
    if (row) rows.push(row);
  }
  return sortAdminPriceRows(rows);
}

async function productExists(
  payload: Payload,
  productId: number
): Promise<boolean> {
  const product = await payload
    .findByID({
      collection: "products",
      id: productId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);
  return product != null;
}

async function readProductRows(
  payload: Payload,
  productId: number
): Promise<AdminPriceRowInput[]> {
  const result = await payload.find({
    collection: "product-prices",
    where: { product: { equals: productId } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
  });
  return rowList(result.docs as unknown[]);
}

/** All stored price rows for one product, normalised for the Prices view. */
export async function listProductPriceRows(args: {
  payload: Payload;
  productId: number;
}): Promise<{ ok: true; rows: AdminPriceRowInput[] } | Failure> {
  if (!(await productExists(args.payload, args.productId))) {
    return { ok: false, status: 404, message: "Product not found" };
  }
  return {
    ok: true,
    rows: await readProductRows(args.payload, args.productId),
  };
}

/** Apply a price-setup choice (default / markup / manual) to one row. */
export async function setRowPriceSetup(args: {
  payload: Payload;
  rowId: number;
  change: PriceSetupChange;
}): Promise<{ ok: true; row: AdminPriceRowInput } | Failure> {
  const existing = await args.payload
    .findByID({
      collection: "product-prices",
      id: args.rowId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null);
  if (!existing) {
    return { ok: false, status: 404, message: "Price row not found" };
  }
  const updated = await args.payload.update({
    collection: "product-prices",
    id: args.rowId,
    data: priceSetupData(args.change),
    depth: 0,
    overrideAccess: true,
  });
  const row = toAdminPriceRowInput(updated);
  if (!row) {
    return {
      ok: false,
      status: 500,
      message: "Price row was saved but could not be read back",
    };
  }
  return { ok: true, row };
}

const UPDATE_BATCH_SIZE = 10;

/**
 * Apply one price-setup choice to every stored row of a product that matches
 * an option-value filter (all constrained groups must match).
 */
export async function applyBulkPriceSetup(args: {
  payload: Payload;
  productId: number;
  filter: OptionValueFilter;
  change: PriceSetupChange;
}): Promise<{ ok: true; count: number; rows: AdminPriceRowInput[] } | Failure> {
  if (!(await productExists(args.payload, args.productId))) {
    return { ok: false, status: 404, message: "Product not found" };
  }
  const allRows = await readProductRows(args.payload, args.productId);
  const matched = filterPriceRowsByOptionValues(allRows, args.filter);
  if (matched.length === 0) {
    return { ok: true, count: 0, rows: [] };
  }

  const data = priceSetupData(args.change);
  const updated: AdminPriceRowInput[] = [];
  for (let index = 0; index < matched.length; index += UPDATE_BATCH_SIZE) {
    const batch = matched.slice(index, index + UPDATE_BATCH_SIZE);
    const saved = await Promise.all(
      batch.map(async (row) => {
        const doc = await args.payload.update({
          collection: "product-prices",
          id: row.id,
          data,
          depth: 0,
          overrideAccess: true,
        });
        return (
          toAdminPriceRowInput(doc) ?? applyPriceSetupToRow(row, args.change)
        );
      })
    );
    updated.push(...saved);
  }
  return { ok: true, count: updated.length, rows: sortAdminPriceRows(updated) };
}
