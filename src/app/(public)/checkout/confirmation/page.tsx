import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { Button } from "@/components/ui/button";
import { getCurrentCustomer, getMyOrder } from "@/lib/customer-auth";
import { isStorefrontEnabled } from "@/lib/storefront";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (!isStorefrontEnabled()) notFound();
  return {
    title: "Order confirmation",
    description: "Your order has been placed.",
    robots: { index: false },
  };
}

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
    <Container>
      <Heading as="h1">Order confirmed</Heading>
      <div className="mx-auto max-w-xl rounded-lg border p-6">
        <p className="text-lg font-semibold text-secondary-foreground">
          Thank you — your order is {order.orderNumber}
        </p>
        <p className="mt-2 text-muted-foreground">
          We have received your order. It is currently a <strong>quote</strong>{" "}
          — our team will review your artwork and follow up with an invoice
          before production.
        </p>

        <dl className="mt-6 grid gap-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Subtotal</dt>
            <dd>${(order.totals?.subtotal ?? 0).toFixed(2)} CAD</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">HST (13%)</dt>
            <dd>${(order.totals?.tax ?? 0).toFixed(2)} CAD</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted-foreground">Shipping</dt>
            <dd>${(order.totals?.shipping ?? 0).toFixed(2)} CAD</dd>
          </div>
          <div className="flex justify-between border-t pt-2 font-semibold">
            <dt>Total</dt>
            <dd>${(order.totals?.total ?? 0).toFixed(2)} CAD</dd>
          </div>
        </dl>

        <p className="mt-4 text-xs text-muted-foreground">
          This confirmation is not a tax invoice. A separate invoice (the
          authoritative tax document) follows by email.
        </p>

        <div className="mt-6 flex flex-wrap gap-3">
          <Button asChild>
            <Link href="/account">View my orders</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/print-products">Continue shopping</Link>
          </Button>
        </div>
      </div>
    </Container>
  );
}
