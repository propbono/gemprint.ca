import { CheckoutHeader } from "@/components/checkout/checkout-header";
import { StepCircle } from "@/components/rebuild-ui";
import { getCurrentCustomer, getMyOrder } from "@/lib/customer-auth";
import { isStorefrontEnabled } from "@/lib/storefront";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LuBadgeCheck } from "react-icons/lu";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (!isStorefrontEnabled()) notFound();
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

export default async function ConfirmationPage({
  searchParams,
}: {
  searchParams: Promise<{ order?: string }>;
}) {
  if (!isStorefrontEnabled()) notFound();

  const { order: orderParam } = await searchParams;
  const orderId = Number(orderParam);
  const customer = await getCurrentCustomer();

  if (!customer) notFound();
  if (!Number.isInteger(orderId) || orderId <= 0) notFound();
  const order = await getMyOrder(customer, orderId);
  if (!order) notFound();

  return (
    <>
      <CheckoutHeader backHref="/print-products" backLabel="Back to shop" />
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
              {order.orderNumber}
            </span>
          </p>
        </div>

        <div className="mt-8 rounded-2xl border p-6">
          <p className="text-sm leading-relaxed text-muted-foreground">
            We have received your order. It is currently a{" "}
            <strong className="text-foreground">quote</strong> — our team will
            review your artwork and follow up with an invoice before production.
          </p>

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
          <Link
            href="/account"
            className="inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
          >
            View my orders
          </Link>
          <Link
            href="/print-products"
            className="inline-flex h-11 items-center justify-center rounded-lg border px-6 text-base font-medium hover:bg-muted"
          >
            Continue shopping
          </Link>
        </div>
      </div>
    </>
  );
}
