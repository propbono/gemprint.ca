import { handlePaymentWebhook } from "@/lib/payments/webhook-router";
import { NextResponse } from "next/server";

function error(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Shared payment webhook endpoint.
 *
 * `[provider]` is resolved against the payment provider registry: unknown or
 * disabled providers answer 404. The raw request body is read once here and
 * passed to the provider verifier alongside the `Request` (whose headers carry
 * the provider's signature header), because a `Request` body cannot be read
 * twice and Stripe signs the raw bytes.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ provider: string }> }
) {
  const { provider } = await params;
  const rawBody = await request.text();

  const result = await handlePaymentWebhook(provider, request, rawBody);

  if (result.status === 200) {
    return new NextResponse(null, { status: 200 });
  }

  return error(result.error, result.status);
}
