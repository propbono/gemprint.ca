import { roundMoney } from "@/lib/money";
import Stripe from "stripe";
import { markOrderPaid } from "../mark-order-paid";

/**
 * Server-side confirmation fallback for the Stripe Checkout return trip.
 *
 * The webhook is the source of truth, but it can lag (or be retried) after the
 * browser lands back on our confirmation page. When the signed-in owner's
 * order is still `pending` with a Stripe Checkout Session id in
 * `paymentReference`, we retrieve that session and — only when every check
 * matches — call the single `markOrderPaid` convergence point so the page can
 * immediately show "Payment received" without waiting on the webhook.
 *
 * Never throws: a missing key, SDK/network error, timeout, or any mismatch
 * resolves to `"pending"` so the confirmation page always renders and the
 * webhook remains the eventual backstop.
 */

/** Bound the Stripe retrieve so the confirmation page can never hang. */
export const STRIPE_RECONCILE_TIMEOUT_MS = 6000;

export type StripeReconcileOrder = {
  id: number | string;
  totals?: { total?: number | null } | null;
};

export type StripeReconcileResult = "paid" | "pending";

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error("stripe_reconcile_timeout"));
    }, timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function retrieveSession(
  secretKey: string,
  sessionId: string,
  timeoutMs: number
): Promise<Stripe.Checkout.Session | null> {
  try {
    const stripe = new Stripe(secretKey, { apiVersion: Stripe.API_VERSION });
    return await withTimeout(
      stripe.checkout.sessions.retrieve(sessionId),
      timeoutMs
    );
  } catch {
    return null;
  }
}

function paymentReference(
  session: Stripe.Checkout.Session,
  fallbackSessionId: string
): string {
  if (typeof session.payment_intent === "string") {
    return session.payment_intent;
  }
  return session.payment_intent?.id ?? session.id ?? fallbackSessionId;
}

/**
 * Return the session gross in dollars when it is a paid CAD session for this
 * exact order id, brand marker, and amount, or `null` on any mismatch.
 */
function matchingPaidGross(
  session: Stripe.Checkout.Session,
  orderId: number | string,
  expectedTotal: number
): number | null {
  if (session.status === "expired") return null;
  if (session.payment_status !== "paid") return null;
  if (session.metadata?.orderId !== String(orderId)) return null;
  if (session.metadata?.brand !== "gemprint") return null;
  if ((session.currency ?? "").toLowerCase() !== "cad") return null;
  if (
    typeof session.amount_total !== "number" ||
    !Number.isFinite(session.amount_total)
  ) {
    return null;
  }
  const gross = roundMoney(session.amount_total / 100);
  return gross === roundMoney(expectedTotal) ? gross : null;
}

export async function reconcileStripeCheckoutSession(
  order: StripeReconcileOrder,
  sessionId: string | null | undefined,
  timeoutMs: number = STRIPE_RECONCILE_TIMEOUT_MS
): Promise<StripeReconcileResult> {
  const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
  const trimmedSessionId =
    typeof sessionId === "string" ? sessionId.trim() : "";
  const expectedTotal = order.totals?.total;
  if (!(secretKey && trimmedSessionId)) return "pending";
  if (typeof expectedTotal !== "number" || !Number.isFinite(expectedTotal)) {
    return "pending";
  }

  const session = await retrieveSession(secretKey, trimmedSessionId, timeoutMs);
  if (!session) return "pending";

  const gross = matchingPaidGross(session, order.id, expectedTotal);
  if (gross == null) return "pending";

  try {
    const result = await markOrderPaid(order.id, {
      provider: "stripe",
      reference: paymentReference(session, trimmedSessionId),
      gross,
      currency: "cad",
    });
    return result.ok ? "paid" : "pending";
  } catch {
    return "pending";
  }
}
