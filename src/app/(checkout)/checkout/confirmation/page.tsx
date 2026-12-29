import { CheckoutHeader } from "@/components/checkout/checkout-header";
import { InteracInstructions } from "@/components/checkout/interac-instructions";
import { PayNowButton } from "@/components/checkout/pay-now-button";
import { PaymentStatusPoller } from "@/components/checkout/payment-status-poller";
import { StepCircle } from "@/components/rebuild-ui";
import {
  getCurrentCustomer,
  getMyOrder,
  getMyOrderByNumber,
} from "@/lib/customer-auth";
import { latestPaypalAttemptDeclined } from "@/lib/payments/paypal-attempt-state";
import {
  INTERAC_PROVIDER_ID,
  buildInteracDetails,
  interacInstructionsText,
} from "@/lib/payments/providers/interac";
import { PAYPAL_PROVIDER_ID } from "@/lib/payments/providers/paypal-client";
import { reconcilePaypalOrder } from "@/lib/payments/providers/paypal-reconcile";
import { STRIPE_PROVIDER_ID } from "@/lib/payments/providers/stripe";
import { reconcileStripeCheckoutSession } from "@/lib/payments/providers/stripe-reconcile";
import {
  getEnabledPaymentProviders,
  getPaymentProvider,
} from "@/lib/payments/registry";
import { firstQueryValue } from "@/lib/query-params";
import type { Customer, Order } from "@/payload-types";
import type { Metadata } from "next";
import { StorefrontLink } from "@/components/storefront-link";
import { notFound } from "next/navigation";
import { LuBadgeCheck, LuClock } from "react-icons/lu";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: "Order confirmation",
    description: "Your order has been placed.",
    robots: { index: false },
  };
}

const TIMELINE = [
  { title: "Order received", detail: "We've logged your quote" },
  { title: "File check & proof", detail: "A real person reviews your artwork" },
  { title: "Printing", detail: "After you approve the proof" },
  { title: "Ready", detail: "Pickup in Toronto or shipped to you" },
];

function PaymentStatus({
  paymentStatus,
  cancelled,
  provider,
  declined,
}: {
  paymentStatus: Order["paymentStatus"];
  cancelled: boolean;
  provider?: string | null;
  declined?: boolean;
}) {
  if (paymentStatus === "pending") {
    if (declined) {
      return (
        <p className="rounded-lg bg-muted p-3 text-sm">
          Your payment could not be completed — you can try again below.
        </p>
      );
    }
    if (cancelled) return null;
    if (provider === INTERAC_PROVIDER_ID) {
      return (
        <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
          <LuClock
            className="mt-0.5 size-4 shrink-0 text-foreground"
            aria-hidden="true"
          />
          <span>
            Payment is <strong>awaiting</strong> — we mark your order paid as
            soon as your Interac e-Transfer arrives. See the instructions below.
          </span>
        </p>
      );
    }
    const providerDefinition = getPaymentProvider(provider);
    if (providerDefinition?.mode === "automatic") {
      const label =
        provider === STRIPE_PROVIDER_ID ? "Stripe" : providerDefinition.label;
      return (
        <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
          <LuClock
            className="mt-0.5 size-4 shrink-0 text-foreground"
            aria-hidden="true"
          />
          <span>
            <strong>Confirming</strong> your payment with {label}…
          </span>
        </p>
      );
    }
    return (
      <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
        <LuClock
          className="mt-0.5 size-4 shrink-0 text-foreground"
          aria-hidden="true"
        />
        <span>
          Payment is <strong>pending</strong> — we&apos;ll confirm your order as
          paid as soon as the payment clears.
        </span>
      </p>
    );
  }
  if (paymentStatus === "paid") {
    return (
      <p className="flex items-start gap-2 rounded-lg bg-muted p-3 text-sm">
        <LuBadgeCheck
          className="mt-0.5 size-4 shrink-0 text-primary"
          aria-hidden="true"
        />
        <span>
          Payment <strong>received</strong> — thank you!
        </span>
      </p>
    );
  }
  if (paymentStatus === "failed") {
    return (
      <p className="rounded-lg bg-muted p-3 text-sm">
        Your payment could not be completed. Please{" "}
        <a className="font-medium underline" href="mailto:orders@gemprint.ca">
          contact us at orders@gemprint.ca
        </a>{" "}
        and we&apos;ll help you arrange payment.
      </p>
    );
  }
  if (paymentStatus === "refunded") {
    return (
      <p className="rounded-lg bg-muted p-3 text-sm">
        This order has been <strong>refunded</strong>.
      </p>
    );
  }
  // unpaid — the quote note below already explains the next steps.
  return null;
}

function resolveRetryProvider(
  cancelled: string | undefined,
  order: Order,
  declined: boolean
): string | null {
  // A pending order normally has no retry affordance (it is being confirmed);
  // an explicit PayPal cancel or a declined PayPal capture makes it retryable
  // again while the order itself stays pending.
  const payable =
    order.paymentStatus === "unpaid" ||
    (order.paymentStatus === "pending" && (cancelled === "1" || declined));
  if (!payable) return null;

  if (order.paymentProvider) {
    const provider = getPaymentProvider(order.paymentProvider);
    // Only automatic rails have a hosted page to retry on; a manual rail's
    // instructions are already shown on this page.
    return provider?.enabled() && provider.mode === "automatic"
      ? order.paymentProvider
      : null;
  }

  const automatic = getEnabledPaymentProviders().find(
    (provider) => provider.mode === "automatic"
  );
  return automatic?.id ?? null;
}

function orderNumberLabel(order: Order): string {
  return order.orderNumber ?? String(order.id);
}

/** Interac e-Transfer details appear only once the order is pending or paid. */
function resolveInteracDetails(
  order: Order,
  orderNumber: string
): ReturnType<typeof buildInteracDetails> | null {
  const payable =
    order.paymentStatus === "pending" || order.paymentStatus === "paid";
  if (order.paymentProvider !== INTERAC_PROVIDER_ID || !payable) return null;
  return buildInteracDetails({ orderNumber, totals: order.totals });
}

/** True when any item was flagged to email artwork over the 64 MB limit. */
function orderHasArtworkToEmail(order: Order): boolean {
  return (order.items ?? []).some((item) => {
    const options = item.options;
    if (!options || typeof options !== "object" || Array.isArray(options)) {
      return false;
    }
    return (
      (options as { artworkEmailRequired?: unknown }).artworkEmailRequired ===
      true
    );
  });
}

function ArtworkToEmailNote({
  show,
  orderNumber,
}: {
  show: boolean;
  orderNumber: string;
}) {
  if (!show) return null;
  return (
    <p
      data-testid="confirmation-artwork-email"
      className="mt-4 rounded-lg bg-muted p-3 text-sm"
    >
      One of your artwork files was over the 64 MB upload limit. Email it to{" "}
      <a className="font-medium underline" href="mailto:orders@gemprint.ca">
        orders@gemprint.ca
      </a>{" "}
      with your order number{" "}
      <span className="font-mono font-bold">{orderNumber}</span> and we&apos;ll
      match it to your order.
    </p>
  );
}

/**
 * Automatic-rail return: if the webhook has not landed yet, reconcile the
 * provider session/capture directly before rendering so the page shows Payment
 * received immediately. Both helpers never throw and are no-ops when the
 * webhook already marked the order paid. Manual rails (Interac) are never
 * reconciled here — an operator confirms those.
 */
async function reconcileReturnedAutomaticOrder(
  customer: Customer,
  order: Order
): Promise<Order> {
  if (order.paymentStatus !== "pending" || !order.paymentReference) {
    return order;
  }
  const provider = getPaymentProvider(order.paymentProvider);
  if (provider?.mode !== "automatic") return order;

  let reconciled: "paid" | "pending" = "pending";
  if (order.paymentProvider === STRIPE_PROVIDER_ID) {
    reconciled = await reconcileStripeCheckoutSession(
      order,
      order.paymentReference
    );
  } else if (order.paymentProvider === PAYPAL_PROVIDER_ID) {
    reconciled = await reconcilePaypalOrder(order, order.paymentReference);
  } else {
    return order;
  }
  if (reconciled !== "paid") return order;
  const refreshed = await getMyOrder(customer, order.id);
  return refreshed ?? order;
}

export default async function ConfirmationPage({
  searchParams,
}: {
  searchParams: Promise<{
    order?: string | string[];
    cancelled?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const orderParam = firstQueryValue(params.order).trim() || undefined;
  const cancelledParam = firstQueryValue(params.cancelled).trim() || undefined;
  const customer = await getCurrentCustomer();

  if (!customer) notFound();

  // `order` is either the numeric order id (checkout redirect) or the order
  // number string (Stripe, PayPal or Interac redirects).
  const numericId = Number(orderParam);
  let order =
    Number.isInteger(numericId) && numericId > 0
      ? await getMyOrder(customer, numericId)
      : orderParam
        ? await getMyOrderByNumber(customer, orderParam)
        : null;
  if (!order) notFound();

  order = await reconcileReturnedAutomaticOrder(customer, order);

  const orderNumber = orderNumberLabel(order);
  // A declined PayPal capture leaves the order pending (retryable) and records
  // a failed/denied payment-event; surface the failure state and a retry.
  const paypalDeclined =
    order.paymentProvider === PAYPAL_PROVIDER_ID &&
    order.paymentStatus === "pending" &&
    (await latestPaypalAttemptDeclined(order.id));
  const retryProviderId = resolveRetryProvider(
    cancelledParam,
    order,
    paypalDeclined
  );
  const isInterac = order.paymentProvider === INTERAC_PROVIDER_ID;
  const isAutomaticPending =
    order.paymentStatus === "pending" &&
    cancelledParam !== "1" &&
    !paypalDeclined &&
    getPaymentProvider(order.paymentProvider)?.mode === "automatic";
  const interacDetails = resolveInteracDetails(order, orderNumber);

  return (
    <>
      <CheckoutHeader backHref="/print-products" backLabel="Back to shop" />
      <PaymentStatusPoller active={isAutomaticPending} />
      <div className="mx-auto max-w-2xl px-4 py-10 md:px-6 md:py-16">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex size-12 items-center justify-center rounded-full bg-primary">
            <LuBadgeCheck
              className="size-6 text-primary-foreground"
              aria-hidden="true"
            />
          </span>
          <h1 className="text-3xl font-bold tracking-tight md:text-4xl">
            Order confirmed
          </h1>
          <p className="text-muted-foreground">
            Thank you — your order is{" "}
            <span className="font-mono font-bold text-foreground">
              {orderNumber}
            </span>
          </p>
        </div>

        <div className="mt-8 rounded-2xl border p-6">
          <PaymentStatus
            paymentStatus={order.paymentStatus}
            cancelled={cancelledParam === "1"}
            provider={order.paymentProvider}
            declined={paypalDeclined}
          />

          <ArtworkToEmailNote
            show={orderHasArtworkToEmail(order)}
            orderNumber={orderNumber}
          />

          {interacDetails && (
            <InteracInstructions
              email={interacDetails.email}
              amountLabel={interacDetails.amountLabel}
              orderNumber={orderNumber}
              summary={interacInstructionsText(interacDetails)}
              paid={order.paymentStatus === "paid"}
            />
          )}

          {retryProviderId && (
            <div className="mt-4 rounded-lg border p-4">
              <p className="text-sm text-muted-foreground">
                Your payment was not completed — you can try again.
              </p>
              <PayNowButton orderId={order.id} providerId={retryProviderId} />
            </div>
          )}

          {order.paymentStatus === "unpaid" &&
            !retryProviderId &&
            !isInterac && (
              <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                We have received your order. It is currently a{" "}
                <strong className="text-foreground">quote</strong> — our team
                will review your artwork and follow up with an invoice before
                production.
              </p>
            )}

          <ol className="mt-6 grid gap-4">
            {TIMELINE.map((step, index) => (
              <li key={step.title} className="flex items-start gap-3">
                <StepCircle>{index + 1}</StepCircle>
                <span className="flex flex-col">
                  <span className="font-medium leading-snug">{step.title}</span>
                  <span className="text-sm text-muted-foreground">
                    {step.detail}
                  </span>
                </span>
              </li>
            ))}
          </ol>

          <dl className="mt-6 grid gap-2 border-t pt-4 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="font-medium tabular-nums">
                ${(order.totals?.subtotal ?? 0).toFixed(2)} CAD
              </dd>
            </div>
            {typeof order.totals?.discount === "number" &&
            order.totals.discount > 0 ? (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Discount</dt>
                <dd className="font-medium tabular-nums text-emerald-600">
                  -${order.totals.discount.toFixed(2)} CAD
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between">
              <dt className="text-muted-foreground">HST (13%)</dt>
              <dd className="font-medium tabular-nums">
                ${(order.totals?.tax ?? 0).toFixed(2)} CAD
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Shipping</dt>
              <dd className="font-medium tabular-nums">
                ${(order.totals?.shipping ?? 0).toFixed(2)} CAD
              </dd>
            </div>
            <div className="flex justify-between border-t pt-2 text-base">
              <dt className="font-semibold">Total</dt>
              <dd className="font-bold tabular-nums">
                ${(order.totals?.total ?? 0).toFixed(2)} CAD
              </dd>
            </div>
          </dl>

          <p className="mt-4 text-xs text-muted-foreground">
            This confirmation is not a tax invoice. A separate invoice (the
            authoritative tax document) follows by email.
          </p>
        </div>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <StorefrontLink
            href="/account"
            className="inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
          >
            View my orders
          </StorefrontLink>
          <StorefrontLink
            href="/print-products"
            className="inline-flex h-11 items-center justify-center rounded-lg border px-6 text-base font-medium hover:bg-muted"
          >
            Continue shopping
          </StorefrontLink>
        </div>
      </div>
    </>
  );
}
