import type { Endpoint } from "payload";
import {
  applyBulkPriceSetup,
  listProductPriceRows,
  setRowPriceSetup,
} from "@/lib/prices/admin-price-actions";
import {
  parseOptionValueFilter,
  parsePriceSetupChange,
} from "@/lib/prices/admin-price-view";
import { isAdminOrOperator } from "./access";

/**
 * Operator-only endpoints backing the per-product admin **Prices** view:
 *
 * - `POST /api/product-prices/price-setup` `{ rowId, mode, markup?, price? }`
 *   applies the row's price setup (default/reset clears both overrides; markup
 *   sets `markupOverride`; manual sets `priceOverride`).
 * - `POST /api/product-prices/apply-price-setup`
 *   `{ productId, filter, mode, markup?, price? }` bulk-applies the choice to
 *   every stored row of the product matching the option-value filter.
 * - `POST /api/product-prices/product-rows` `{ productId }` returns the
 *   product's stored rows (used to refresh the list after "check price"
 *   quotes through `POST /api/orders/quote-item`).
 *
 * All three are guarded by `isAdminOrOperator` (401 for anonymous/customers)
 * and validate their input (400).
 */

function unauthorized(): Response {
  return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
}

function badRequest(message: string): Response {
  return Response.json({ ok: false, message }, { status: 400 });
}

function positiveInt(value: unknown): number | null {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
}

async function readJsonBody(req: {
  json?: () => Promise<unknown>;
}): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false }> {
  try {
    const body = await req.json?.();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false };
    }
    return { ok: true, body: body as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

export const productPriceAdminEndpoints: Endpoint[] = [
  {
    method: "post",
    path: "/price-setup",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();
      const parsedBody = await readJsonBody(req);
      if (!parsedBody.ok) return badRequest("Invalid request body");
      const { body } = parsedBody;

      const rowId = positiveInt(body.rowId);
      if (rowId == null) {
        return badRequest("rowId must be a positive integer");
      }
      const parsedChange = parsePriceSetupChange(body);
      if (!parsedChange.ok) return badRequest(parsedChange.error);

      const result = await setRowPriceSetup({
        payload: req.payload,
        rowId,
        change: parsedChange.change,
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
  {
    method: "post",
    path: "/apply-price-setup",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();
      const parsedBody = await readJsonBody(req);
      if (!parsedBody.ok) return badRequest("Invalid request body");
      const { body } = parsedBody;

      const productId = positiveInt(body.productId);
      if (productId == null) {
        return badRequest("productId must be a positive integer");
      }
      const parsedFilter = parseOptionValueFilter(body.filter);
      if (!parsedFilter.ok) return badRequest(parsedFilter.error);
      const parsedChange = parsePriceSetupChange(body);
      if (!parsedChange.ok) return badRequest(parsedChange.error);

      const result = await applyBulkPriceSetup({
        payload: req.payload,
        productId,
        filter: parsedFilter.filter,
        change: parsedChange.change,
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
  {
    method: "post",
    path: "/product-rows",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();
      const parsedBody = await readJsonBody(req);
      if (!parsedBody.ok) return badRequest("Invalid request body");

      const productId = positiveInt(parsedBody.body.productId);
      if (productId == null) {
        return badRequest("productId must be a positive integer");
      }
      const result = await listProductPriceRows({
        payload: req.payload,
        productId,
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
