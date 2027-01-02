import { roundMoney } from "@/lib/money";
import { completeSelection } from "@/lib/order-items";
import { DEFAULT_MARKUP, resolveMarkup } from "@/lib/storefront";
import type { Endpoint, Payload } from "payload";
import { isAdminOrOperator } from "./access";

/**
 * Operator-only live quote for a manual-order item combination.
 *
 * `POST /api/orders/quote-item` accepts `{ productId, optionIds, quantity }`
 * (the non-qty option ids + a quantity price break) and runs the shared
 * write-through quote service (`src/lib/prices/quote.ts`), which reads the
 * sparse `product-prices` cache, quotes SinaLite once when the combination is
 * not cached, and stores the row. The admin items UI calls this when the
 * preloaded catalogue snapshot has no cached row for the chosen combination,
 * so the form displays a price and the next save finds it cached. The
 * per-product admin Prices view also calls it to populate never-quoted tiers,
 * including for inactive products.
 *
 * Guarded by `isAdminOrOperator`; anonymous and customer sessions get 401. The
 * public storefront price route is never used from the admin.
 */

type QuoteProduct = {
  id: number | string;
  name?: string | null;
  active?: boolean | null;
  sinaLiteProductId?: string | null;
  markup?: number | null;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  optionGroups?: unknown;
};

function unauthorized(): Response {
  return Response.json({ ok: false, message: "Unauthorized" }, { status: 401 });
}

function badRequest(message: string): Response {
  return Response.json({ ok: false, message }, { status: 400 });
}

type ParsedQuoteItem =
  | { ok: true; productId: number; optionIds: number[]; quantity: number }
  | { ok: false; error: string };

function parseQuoteItemBody(body: unknown): ParsedQuoteItem {
  const raw = (body ?? {}) as Record<string, unknown>;
  const productId = Number(raw.productId);
  const quantity = Number(raw.quantity);
  const optionIds = Array.isArray(raw.optionIds)
    ? (raw.optionIds as unknown[])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id))
    : [];

  if (!Number.isInteger(productId)) {
    return { ok: false, error: "productId must be an integer" };
  }
  if (!Number.isInteger(quantity) || quantity < 1) {
    return { ok: false, error: "quantity must be a positive whole number" };
  }
  return { ok: true, productId, optionIds, quantity };
}

async function loadQuoteProduct(
  payload: Payload,
  productId: number
): Promise<QuoteProduct | null> {
  const product = (await payload
    .findByID({
      collection: "products",
      id: productId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
    })
    .catch(() => null)) as QuoteProduct | null | undefined;
  return product ?? null;
}

async function loadQuotePricing(payload: Payload): Promise<{
  defaultMarkup?: unknown;
  priceRefreshDays?: unknown;
} | null> {
  return (await payload
    .findGlobal({ slug: "pricing", depth: 0, overrideAccess: true })
    .catch(() => null)) as {
    defaultMarkup?: unknown;
    priceRefreshDays?: unknown;
  } | null;
}

export const orderQuoteEndpoints: Endpoint[] = [
  {
    method: "post",
    path: "/quote-item",
    handler: async (req) => {
      if (!isAdminOrOperator({ req })) return unauthorized();

      let body: unknown;
      try {
        body = await req.json?.();
      } catch {
        return badRequest("Invalid request body");
      }

      const parsed = parseQuoteItemBody(body);
      if (!parsed.ok) return badRequest(parsed.error);

      const product = await loadQuoteProduct(req.payload, parsed.productId);
      if (!product) {
        return badRequest("Product not found");
      }

      const complete = completeSelection(
        {
          id: product.id,
          name: product.name ?? null,
          optionGroups: (product.optionGroups ?? []) as Parameters<
            typeof completeSelection
          >[0]["optionGroups"],
          minQuantity: product.minQuantity ?? null,
          maxQuantity: product.maxQuantity ?? null,
          markup: product.markup ?? null,
        },
        parsed.optionIds,
        parsed.quantity
      );
      if (!complete.ok) return badRequest(complete.error);

      const pricing = await loadQuotePricing(req.payload);
      const markup = resolveMarkup(
        product.markup,
        typeof pricing?.defaultMarkup === "number"
          ? pricing.defaultMarkup
          : DEFAULT_MARKUP
      );

      if (
        typeof product.sinaLiteProductId !== "string" ||
        product.sinaLiteProductId.trim() === ""
      ) {
        return badRequest("This product has no SinaLite SKU to quote");
      }

      // Lazy import keeps the write-through service (which imports
      // payload.config) out of the static Orders → endpoint → config cycle.
      const { resolveCombinationRetailPrice } = await import(
        "@/lib/prices/quote"
      );
      const result = await resolveCombinationRetailPrice({
        product: {
          id: Number(product.id),
          name: product.name ?? null,
          sinaLiteProductId: product.sinaLiteProductId,
          optionGroups: (product.optionGroups ?? []) as Parameters<
            typeof completeSelection
          >[0]["optionGroups"],
        },
        optionIds: complete.fullOptionIds,
        markup,
        priceRefreshDays: pricing?.priceRefreshDays,
        deps: { payload: req.payload },
      });

      if (result.price == null) {
        return Response.json(
          { ok: false, message: "This combination could not be priced" },
          { status: 422 }
        );
      }

      return Response.json({
        ok: true,
        lineTotal: result.price,
        unitPrice: roundMoney(result.price / parsed.quantity),
      });
    },
  },
];
