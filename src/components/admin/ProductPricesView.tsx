import {
  type AdminPriceRowInput,
  sortAdminPriceRows,
  toAdminPriceRowInput,
  toAdminViewProduct,
} from "@/lib/prices/admin-price-view";
import { DEFAULT_MARKUP } from "@/lib/storefront";
import { isAdminOrOperator } from "@/payload/access";
import { Gutter } from "@payloadcms/ui";
import type { DocumentViewServerProps } from "payload";
import { ProductPricesPanel } from "./ProductPricesPanel";

/**
 * Custom Payload document view on `products` — `/admin/collections/products/:id/prices`
 * (also exposed as the **Prices** tab on the product edit view).
 *
 * Server component: reads the product's stored `product-prices` rows and the
 * `pricing` global's default markup through the request's own Payload client,
 * then renders the interactive client panel. Access is the same admin/operator
 * gate as every other price admin surface; the panel's writes go through the
 * operator-only `product-prices` endpoints (`price-setup`, `product-rows`),
 * the existing per-row sync endpoint (`product-prices/sync-current`) and the
 * operator quote endpoint (`POST /api/orders/quote-item`) for populating
 * never-quoted quantity tiers.
 */

function messagePage(title: string, body: string) {
  return (
    <Gutter>
      <div style={{ padding: "24px 0" }}>
        <h1 style={{ fontSize: "22px", margin: 0 }}>{title}</h1>
        <p style={{ fontSize: "13px", marginTop: "8px" }}>{body}</p>
      </div>
    </Gutter>
  );
}

export async function ProductPricesView(props: DocumentViewServerProps) {
  const req = props.initPageResult.req;
  const { payload } = req;
  if (!isAdminOrOperator({ req })) {
    return messagePage("Prices", "Operator sign-in required.");
  }

  const rawId = props.doc?.id ?? props.params?.id;
  const productId = Number(rawId);
  if (!Number.isInteger(productId) || productId < 1) {
    return messagePage("Prices", "This view needs a saved product.");
  }

  const [productDoc, rowsResult, pricingDoc] = await Promise.all([
    payload
      .findByID({
        collection: "products",
        id: productId,
        depth: 0,
        overrideAccess: true,
        disableErrors: true,
      })
      .catch(() => null),
    payload
      .find({
        collection: "product-prices",
        where: { product: { equals: productId } },
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })
      .catch(() => null),
    payload
      .findGlobal({ slug: "pricing", depth: 0, overrideAccess: true })
      .catch(() => null),
  ]);

  const product = toAdminViewProduct(productDoc);
  if (!product) {
    return messagePage("Prices", "Product not found.");
  }

  const rows: AdminPriceRowInput[] = [];
  for (const doc of rowsResult?.docs ?? []) {
    const row = toAdminPriceRowInput(doc);
    if (row) rows.push(row);
  }
  const pricingMarkup = (pricingDoc as { defaultMarkup?: unknown } | null)
    ?.defaultMarkup;
  const defaultMarkup =
    typeof pricingMarkup === "number" && Number.isFinite(pricingMarkup)
      ? pricingMarkup
      : DEFAULT_MARKUP;
  const apiRoute =
    typeof payload.config?.routes?.api === "string"
      ? payload.config.routes.api
      : "/api";

  return (
    <Gutter>
      <ProductPricesPanel
        product={product}
        initialRows={sortAdminPriceRows(rows)}
        defaultMarkup={defaultMarkup}
        apiRoute={apiRoute}
      />
    </Gutter>
  );
}
