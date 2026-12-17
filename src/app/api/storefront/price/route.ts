import { getActiveProductById, getPricing } from "@/lib/payload-data";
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
import { NextResponse } from "next/server";

const priceCache = createPriceCache();

type PriceResponse = {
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
      productId: number;
      variantId: string;
      optionIds: number[];
      quantity: number;
    }
  | { ok: false; error: string };

function errorResponse(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function priceResponse(price: number | null, quantity: number) {
  return NextResponse.json({
    price,
    currency: "CAD",
    quantity,
    quotedAt: new Date().toISOString(),
    onRequest: price === null,
    source: price === null ? "on-request" : "sinalite",
  } satisfies PriceResponse);
}

function parsePriceRequest(record: Record<string, unknown>): ParsedRequest {
  const { productId, variantId, optionIds, quantity } = record;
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
  if (
    typeof quantity !== "number" ||
    !Number.isFinite(quantity) ||
    quantity <= 0
  ) {
    return { ok: false, error: "quantity must be a positive number" };
  }
  return {
    ok: true,
    productId,
    variantId,
    optionIds,
    quantity,
  };
}

async function resolvePrice(input: {
  productId: number;
  variantId: string;
  optionIds: number[];
  quantity: number;
}) {
  const product = await getActiveProductById(input.productId);
  if (!product || product.active !== true) {
    return errorResponse("product not found", 404);
  }

  const variant = (product.variants ?? []).find(
    (candidate) => candidate.sinaLiteProductId === input.variantId
  );
  if (!variant) {
    return errorResponse("variant not found", 404);
  }

  const combination = validateCombination(
    variant,
    input.optionIds,
    input.quantity
  );
  if (!combination.ok) {
    return errorResponse(combination.error, 400);
  }

  const cacheKey = priceCacheKey(
    variant.sinaLiteProductId,
    combination.optionIds
  );
  const cached = priceCache.get(cacheKey);
  if (cached !== undefined) {
    return priceResponse(cached, input.quantity);
  }

  const sinaLitePrice = await fetchSinaLitePrice(
    variant.sinaLiteProductId,
    combination.optionIds
  );

  const pricing = await getPricing();
  const markup = resolveMarkup(
    product.markup,
    pricing?.defaultMarkup ?? DEFAULT_MARKUP
  );
  const price =
    sinaLitePrice === null
      ? null
      : computeStorefrontPrice(sinaLitePrice, markup);

  priceCache.set(cacheKey, price);

  return priceResponse(price, input.quantity);
}

export async function POST(request: Request) {
  // The whole storefront is behind a feature flag; with it off every new route
  // (pages and this endpoint) behaves as if it does not exist.
  if (!isStorefrontEnabled()) {
    return errorResponse("not found", 404);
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
