import {
  getActiveProductById,
  getPricing,
  getProductPriceRows,
} from "@/lib/payload-data";
import { storedCombinationPrice } from "@/lib/prices/storefront-prices";
import { extractClientIp } from "@/lib/rate-limit";
import {
  createPriceCache,
  fetchSinaLitePrice,
  priceCacheKey,
} from "@/lib/sinalite";
import {
  DEFAULT_MARKUP,
  computeStorefrontPrice,
  isStorefrontEnabled,
  resolveMarkup,
  validateCombination,
  validatePriceRequestShape,
} from "@/lib/storefront";
import { checkStorefrontPriceRateLimit } from "@/lib/storefront-rate-limit";
import { NextResponse } from "next/server";

/**
 * Per-instance price cache. Bounded + LRU evicted (see `createPriceCache`) so the
 * public endpoint cannot grow memory without bound, and single-flight per key so
 * concurrent identical requests cost SinaLite one call. It is not shared across
 * serverless instances; no shared store is provisioned.
 */
const priceCache = createPriceCache();

type PriceTier = {
  price: number | null;
  currency: string;
  quantity: number;
  quotedAt: string;
  onRequest: boolean;
  source: "sinalite" | "on-request";
};

type ParsedRequest =
  | {
      ok: true;
      kind: "single";
      productId: number;
      variantId: string;
      optionIds: number[];
      quantity: number;
    }
  | {
      ok: true;
      kind: "batch";
      productId: number;
      variantId: string;
      optionIds: number[];
      quantities: number[];
    }
  | { ok: false; error: string };

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function tierResponse(price: number | null, quantity: number): PriceTier {
  return {
    price,
    currency: "CAD",
    quantity,
    quotedAt: new Date().toISOString(),
    onRequest: price === null,
    source: price === null ? "on-request" : "sinalite",
  };
}

function parseQuantities(
  record: Record<string, unknown>
): { ok: true; values: number[] } | { ok: false; error: string } {
  const hasSingle = "quantity" in record;
  const hasBatch = "quantities" in record;
  if (hasSingle && hasBatch) {
    return { ok: false, error: "send either quantity or quantities, not both" };
  }
  if (hasBatch) {
    const raw = record.quantities;
    if (
      !Array.isArray(raw) ||
      raw.length === 0 ||
      !raw.every(
        (quantity) =>
          typeof quantity === "number" &&
          Number.isFinite(quantity) &&
          quantity > 0
      )
    ) {
      return {
        ok: false,
        error: "quantities must be a non-empty array of positive numbers",
      };
    }
    return { ok: true, values: [...new Set(raw)] };
  }
  const quantity = record.quantity;
  if (
    typeof quantity !== "number" ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    return { ok: false, error: "quantity must be a positive number" };
  }
  return { ok: true, values: [quantity] };
}

function parsePriceRequest(record: Record<string, unknown>): ParsedRequest {
  const { productId, variantId, optionIds } = record;
  if (typeof productId !== "number" || !Number.isInteger(productId)) {
    return { ok: false, error: "productId must be an integer" };
  }
  if (typeof variantId !== "string" || variantId.length === 0) {
    return { ok: false, error: "variantId must be a non-empty string" };
  }
  if (
    !(
      Array.isArray(optionIds) &&
      optionIds.every((id) => typeof id === "number" && Number.isInteger(id))
    )
  ) {
    return { ok: false, error: "optionIds must be an array of integers" };
  }
  const quantities = parseQuantities(record);
  if (!quantities.ok) {
    return { ok: false, error: quantities.error };
  }
  if ("quantities" in record) {
    return {
      ok: true,
      kind: "batch",
      productId,
      variantId,
      optionIds,
      quantities: quantities.values,
    };
  }
  return {
    ok: true,
    kind: "single",
    productId,
    variantId,
    optionIds,
    quantity: quantities.values[0],
  };
}

async function resolvePrice(input: Exclude<ParsedRequest, { ok: false }>) {
  const product = await getActiveProductById(input.productId);
  if (!product || product.active !== true) {
    return errorResponse("product not found", 404);
  }

  // A product is one SinaLite SKU; the requested variant must be that SKU.
  if (product.sinaLiteProductId !== input.variantId) {
    return errorResponse("variant not found", 404);
  }

  const quantities =
    input.kind === "batch" ? input.quantities : [input.quantity];

  const combinations: number[][] = [];
  for (const quantity of quantities) {
    const combination = validateCombination(product, input.optionIds, quantity);
    if (!combination.ok) {
      return errorResponse(combination.error, 400);
    }
    combinations.push(combination.optionIds);
  }

  const pricing = await getPricing();
  const markup = resolveMarkup(
    product.markup,
    pricing?.defaultMarkup ?? DEFAULT_MARKUP
  );

  // One Payload query per product for its stored SinaLite price matrix rows;
  // combinations are matched in memory by option-id set. A missing row (e.g.
  // catalogue not yet refreshed, or a brand-new combination) falls back to the
  // live SinaLite quote so the storefront never breaks.
  const priceRows = await getProductPriceRows(product.id);

  const tiers = await Promise.all(
    quantities.map(async (quantity, index) => {
      const combination = combinations[index];
      const storedPrice = storedCombinationPrice(
        priceRows,
        combination,
        markup
      );
      if (storedPrice !== null) {
        return tierResponse(storedPrice, quantity);
      }

      const cacheKey = priceCacheKey(product.sinaLiteProductId, combination);
      const price = await priceCache.getOrFetch(cacheKey, async () => {
        const sinaLitePrice = await fetchSinaLitePrice(
          product.sinaLiteProductId,
          combination
        );
        return sinaLitePrice === null
          ? null
          : computeStorefrontPrice(sinaLitePrice, markup);
      });

      return tierResponse(price, quantity);
    })
  );

  if (input.kind === "single") {
    return NextResponse.json(tiers[0]);
  }
  return NextResponse.json({ tiers });
}

export async function POST(request: Request) {
  // The whole storefront is behind a feature flag; with it off every new route
  // (pages and this endpoint) behaves as if it does not exist.
  if (!isStorefrontEnabled()) {
    return errorResponse("not found", 404);
  }

  // Unauthenticated public endpoint: throttle per client IP (in-memory, per
  // instance). One HTTP request counts once, so a batch quote is one request.
  // Limiting happens before parsing so malformed floods are throttled too.
  const rateLimit = checkStorefrontPriceRateLimit(
    extractClientIp(request.headers)
  );
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: "too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(rateLimit.retryAfterSeconds) },
      }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return errorResponse("request body must be valid JSON", 400);
  }

  const shape = validatePriceRequestShape(body);
  if (!shape.ok) {
    return errorResponse(shape.error, 400);
  }

  const parsed = parsePriceRequest(shape.body);
  if (!parsed.ok) {
    return errorResponse(parsed.error, 400);
  }

  return resolvePrice(parsed);
}
