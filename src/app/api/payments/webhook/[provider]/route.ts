import { handlePaymentWebhook } from "@/lib/payments/webhook-router";
import { isStorefrontEnabled } from "@/lib/storefront";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Shared payment webhook endpoint.
 *
 * `[provider]` is resolved against the payment provider registry: unknown or
 * disabled providers answer 404. Stripe is registered; until its signature
 * verification ships (next slice) its stubbed `verifyAndParseWebhook` returns
 * null, so the route answers 400 for Stripe. Flag-gated like the other
 * storefront routes: when `STOREFRONT_ENABLED` is off it 404s.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  if (!isStorefrontEnabled()) {
    return error("not found", 404);
  }

  const { provider } = await params;

  const result = await handlePaymentWebhook(provider, request);

  if (result.status === 200) {
    return new NextResponse(null, { status: 200 });
  }

  return error(result.error, result.status);
}
