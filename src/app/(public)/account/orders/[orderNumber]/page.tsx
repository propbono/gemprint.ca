import { ReorderButton } from "@/components/account/reorder-button";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { getOrderRestrictedDetails } from "@/lib/account-order-details";
import {
  formatCad,
  formatOrderDate,
  invoiceStatusLabel,
  jobStatusLabel,
  paymentStatusLabel,
  storedOptionLabels,
} from "@/lib/account-orders";
import { getCurrentCustomer, getMyOrderByNumber } from "@/lib/customer-auth";
import { relationshipId } from "@/lib/order-items";
import { orderItemProductId } from "@/lib/reorder";
import { safeTrackingUrl } from "@/lib/tracking";
import type { Address, Order } from "@/payload-types";
import type { Metadata } from "next";
import { StorefrontLink } from "@/components/storefront-link";
import { notFound, redirect } from "next/navigation";
import { LuArrowLeft } from "react-icons/lu";

export const dynamic = "force-dynamic";

type Params = Promise<{ orderNumber: string }>;

export async function generateMetadata({
  params,
}: {
  params: Params;
}): Promise<Metadata> {
  const { orderNumber } = await params;
  return {
    title: `Order ${orderNumber}`,
    description: "View your order details.",
    alternates: {
      canonical: `/account/orders/${encodeURIComponent(orderNumber)}`,
    },
    robots: { index: false },
  };
}

function numericRelationshipId(value: unknown): number | null {
  const id = relationshipId(value);
  const numeric = typeof id === "string" ? Number(id) : id;
  return typeof numeric === "number" && Number.isInteger(numeric)
    ? numeric
    : null;
}

function TrackingCard({
  carrier,
  number,
  url,
}: {
  carrier: string | null;
  number: string | null;
  url: string | null;
}) {
  if (!(carrier || number || url)) return null;
  return (
    <div className="mb-8 rounded-xl border bg-card p-4 sm:p-5">
      <Heading as="h2" className="mb-3 text-xl sm:text-xl">
        Tracking
      </Heading>
      <dl className="grid gap-2 text-sm">
        {carrier ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Carrier</dt>
            <dd className="font-medium text-foreground">{carrier}</dd>
          </div>
        ) : null}
        {number ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Tracking number</dt>
            <dd className="font-medium tabular-nums text-foreground">
              {number}
            </dd>
          </div>
        ) : null}
        {url ? (
          <div className="flex justify-between gap-4">
            <dt className="text-muted-foreground">Track</dt>
            <dd>
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-foreground underline underline-offset-4 hover:text-muted-foreground"
              >
                Track shipment
              </a>
            </dd>
          </div>
        ) : null}
      </dl>
    </div>
  );
}

function StatusCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <dt className="font-mono text-xs uppercase tracking-[0.12em] text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-1 font-medium text-foreground">{value}</dd>
    </div>
  );
}

function shippingAddressLines(address: Address): string[] {
  const cityLine = [address.city, address.province, address.postalCode]
    .filter((part): part is string => Boolean(part?.trim()))
    .join(" ");
  return [
    address.recipient,
    address.line1,
    address.line2,
    cityLine,
    address.country,
  ].filter((part): part is string => Boolean(part?.trim()));
}

function OrderItemRow({
  item,
  productName,
  artworkFileName,
}: {
  item: Order["items"][number];
  productName: string;
  artworkFileName: string | null;
}) {
  const optionLabels = storedOptionLabels(item.options);
  const designFee =
    typeof item.designFee === "number" && item.designFee > 0
      ? item.designFee
      : null;
  return (
    <li className="rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-medium leading-snug text-foreground">
            {productName}
          </p>
          <p className="mt-1 text-sm text-muted-foreground">
            Quantity: {item.quantity.toLocaleString("en-CA")}
          </p>
          {optionLabels.length > 0 ? (
            <p className="mt-1 font-mono text-xs text-muted-foreground">
              {optionLabels.join(" · ")}
            </p>
          ) : null}
          {artworkFileName ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Artwork:{" "}
              <span className="font-medium text-foreground">
                {artworkFileName}
              </span>
            </p>
          ) : null}
        </div>
        <dl className="grid gap-1 text-right text-sm">
          <div className="flex justify-end gap-3">
            <dt className="text-muted-foreground">Unit price</dt>
            <dd className="font-medium tabular-nums">
              {formatCad(item.unitPrice)}
            </dd>
          </div>
          <div className="flex justify-end gap-3">
            <dt className="text-muted-foreground">Line total</dt>
            <dd className="font-medium tabular-nums">
              {formatCad(item.lineTotal)}
            </dd>
          </div>
          {designFee != null ? (
            <div className="flex justify-end gap-3">
              <dt className="text-muted-foreground">Design service</dt>
              <dd className="font-medium tabular-nums">
                {formatCad(designFee)}
              </dd>
            </div>
          ) : null}
        </dl>
      </div>
    </li>
  );
}

export default async function AccountOrderDetailPage({
  params,
}: {
  params: Params;
}) {
  const { orderNumber } = await params;
  const customer = await getCurrentCustomer();
  if (!customer) redirect("/account");

  const order = await getMyOrderByNumber(customer, orderNumber);
  if (!order) notFound();

  const details = await getOrderRestrictedDetails(order);
  const displayNumber = order.orderNumber ?? orderNumber;
  const addressLines = details.shippingAddress
    ? shippingAddressLines(details.shippingAddress)
    : [];
  const trackingCarrier = order.trackingCarrier?.trim() || null;
  const trackingNumber = order.trackingNumber?.trim() || null;
  const trackingUrl = safeTrackingUrl(order.trackingUrl);

  return (
    <Container>
      <div className="mx-auto max-w-3xl">
        <StorefrontLink
          href="/account"
          className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <LuArrowLeft className="size-4" aria-hidden="true" />
          Back to my orders
        </StorefrontLink>

        <p className="mb-2 font-mono text-sm text-muted-foreground">
          Order details
        </p>
        <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
          <div>
            <Heading as="h1" className="mb-1 font-mono">
              {displayNumber}
            </Heading>
            <p className="text-sm text-muted-foreground">
              {formatOrderDate(order.createdAt)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ReorderButton orderNumber={displayNumber} />
            {order.wavePdfUrl ? (
              <a
                href={order.wavePdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-9 items-center rounded-md border px-4 text-sm font-medium text-foreground hover:bg-muted"
              >
                Download invoice (PDF)
              </a>
            ) : null}
          </div>
        </div>

        <dl className="mb-8 grid gap-3 sm:grid-cols-3">
          <StatusCard
            label="Job status"
            value={jobStatusLabel(order.jobStatus)}
          />
          <StatusCard
            label="Payment"
            value={paymentStatusLabel(order.paymentStatus)}
          />
          <StatusCard
            label="Invoice"
            value={invoiceStatusLabel(order.invoiceStatus)}
          />
        </dl>

        <Heading as="h2">Items</Heading>
        <ul className="mb-8 grid gap-4">
          {order.items.map((item, index) => {
            const productId = orderItemProductId(item.product);
            const productName =
              (productId != null
                ? details.productNames.get(productId)
                : null) ??
              (item.product &&
              typeof item.product === "object" &&
              "name" in item.product &&
              typeof item.product.name === "string"
                ? item.product.name
                : null) ??
              "Product";
            const printFileId = numericRelationshipId(item.printFile);
            const artworkFileName =
              (printFileId != null
                ? details.artworkFileNames.get(printFileId)
                : null) ??
              (item.printFile &&
              typeof item.printFile === "object" &&
              "displayName" in item.printFile &&
              typeof item.printFile.displayName === "string"
                ? item.printFile.displayName
                : null);
            return (
              <OrderItemRow
                key={item.id ?? index}
                item={item}
                productName={productName}
                artworkFileName={artworkFileName}
              />
            );
          })}
        </ul>

        <div className="mb-8 rounded-xl border bg-card p-4 sm:p-5">
          <Heading as="h2" className="mb-3 text-xl sm:text-xl">
            Totals
          </Heading>
          <dl className="grid gap-2 text-sm">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="font-medium tabular-nums">
                {formatCad(order.totals?.subtotal)} CAD
              </dd>
            </div>
            {typeof order.totals?.discount === "number" &&
            order.totals.discount > 0 ? (
              <div className="flex justify-between">
                <dt className="text-muted-foreground">Discount</dt>
                <dd className="font-medium tabular-nums text-emerald-600">
                  -{formatCad(order.totals.discount)} CAD
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between">
              <dt className="text-muted-foreground">HST (13%)</dt>
              <dd className="font-medium tabular-nums">
                {formatCad(order.totals?.tax)} CAD
              </dd>
            </div>
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Shipping</dt>
              <dd className="font-medium tabular-nums">
                {formatCad(order.totals?.shipping)} CAD
              </dd>
            </div>
            <div className="flex justify-between border-t pt-2 text-base">
              <dt className="font-semibold">Total</dt>
              <dd className="font-bold tabular-nums">
                {formatCad(order.totals?.total)} CAD
              </dd>
            </div>
          </dl>
        </div>

        {order.jobStatus === "shipped" || order.jobStatus === "delivered" ? (
          <TrackingCard
            carrier={trackingCarrier}
            number={trackingNumber}
            url={trackingUrl}
          />
        ) : null}

        {addressLines.length > 0 ? (
          <div className="mb-8 rounded-xl border bg-card p-4 sm:p-5">
            <Heading as="h2" className="mb-3 text-xl sm:text-xl">
              Shipping address
            </Heading>
            <address className="text-sm not-italic leading-relaxed text-muted-foreground">
              {addressLines.map((line) => (
                <span key={line} className="block">
                  {line}
                </span>
              ))}
            </address>
          </div>
        ) : null}
      </div>
    </Container>
  );
}
