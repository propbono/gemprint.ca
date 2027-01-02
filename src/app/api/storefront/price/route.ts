import { getActiveProductById, getPricing } from "@/lib/payload-data";
import { withPriceCacheTimeout } from "@/lib/prices/cache";
import { createRequestPriceRowLoader } from "@/lib/prices/quote";
import { extractClientIp } from "@/lib/rate-limit";
import { validatePriceRequestShape } from "@/lib/storefront";
import {
  resolveQuotedPriceForCombination,
  validateQuoteSelection,
} from "@/lib/storefront-quote";
import { checkStorefrontPriceRateLimit } from "@/lib/storefront-rate-limit";
import { NextResponse } from "next/server";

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
    const combination = validateQuoteSelection(
      product,
      input.optionIds,
      quantity
    );
    if (!combination.ok) {
      return errorResponse(combination.error, 400);
    }
    combinations.push(combination.optionIds);
  }

  const pricing = await getPricing();
  // One row loader per request: every quantity tier shares the same product
  // rows read instead of re-querying Payload once per tier.
  const getPriceRows = createRequestPriceRowLoader();

  // Every tier goes through the shared write-through quote service: a stored
  // `product-prices` row (`priceOverride` wins, else the row's `markupOverride`
  // over the product markup) is served from Payload, otherwise SinaLite is
  // quoted once and the row is stored.
  const tiers = await Promise.all(
    quantities.map(async (quantity, index) => {
      const price = await resolveQuotedPriceForCombination({
        product,
        optionIds: combinations[index],
        pricing,
        getPriceRows,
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

  return withPriceCacheTimeout(() => resolvePrice(parsed));
}
