import type { Endpoint } from "payload";
import { isAdminOrOperator } from "./access";
import { buildOrderCatalogue } from "./order-catalogue";

/**
 * Operator-only catalogue snapshot for the manual-order admin form.
 *
 * `GET /api/orders/order-catalogue` returns categories, active products with
 * their option groups, the operator-attachable print files (id + displayName),
 * the stored `product-prices` rows grouped by product and the pricing global's
 * `defaultMarkup` — one compact JSON, no N+1. The admin items component
 * fetches it once on mount and cascades Category -> Product -> option groups ->
 * Quantity entirely in the browser.
 *
 * Guarded by `isAdminOrOperator`; anonymous and customer sessions get 401.
 * Responses are `no-store` so an operator always sees freshly refreshed prices.
 */
export const orderCatalogueEndpoints: Endpoint[] = [
  {
    method: "get",
    path: "/order-catalogue",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) {
        return Response.json(
          { ok: false, message: "Unauthorized" },
          { status: 401 }
        );
      }

      const snapshot = await buildOrderCatalogue(req.payload);
      return Response.json(snapshot, {
        headers: { "Cache-Control": "no-store" },
      });
    },
  },
];
