import type { Endpoint } from "payload";
import { syncProductPriceRow } from "@/lib/prices/sync-current-price";
import { isAdminOrOperator } from "./access";

/**
 * Operator-only on-demand price sync for one Product Price row:
 * `POST /api/product-prices/sync-current` with `{ id }`. Re-quotes the row's
 * combination from SinaLite and updates its wholesale basePrice/labels while
 * preserving manual overrides. Returns 401 unauthorized, 400 invalid id,
 * 404 missing row/product, 422 unpriceable.
 */
export const productPriceSyncEndpoints: Endpoint[] = [
  {
    method: "post",
    path: "/sync-current",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) {
        return Response.json(
          { ok: false, message: "Unauthorized" },
          { status: 401 }
        );
      }

      let body: unknown;
      try {
        body = await req.json?.();
      } catch {
        return Response.json(
          { ok: false, message: "Invalid request body" },
          { status: 400 }
        );
      }
      const id = Number((body as { id?: unknown } | null)?.id);
      if (!Number.isInteger(id) || id < 1) {
        return Response.json(
          { ok: false, message: "id must be a positive integer" },
          { status: 400 }
        );
      }

      const result = await syncProductPriceRow({
        payload: req.payload,
        rowId: id,
      });
      if (!result.ok) {
        return Response.json(
          { ok: false, message: result.message },
          { status: result.status }
        );
      }
      return Response.json(result);
    },
  },
];
