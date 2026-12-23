import { AccountAuth } from "@/components/account/account-auth";
import { LogoutButton } from "@/components/account/logout-button";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { getCurrentCustomer, getMyOrders } from "@/lib/customer-auth";
import { isStorefrontEnabled } from "@/lib/storefront";
import type { Order } from "@/payload-types";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (!isStorefrontEnabled()) notFound();
  return {
    title: "Account",
    description: "Sign in to view your orders and account details.",
    alternates: { canonical: "/account" },
  };
}

function statusLabel(status: Order["jobStatus"]): string {
  const labels: Record<Order["jobStatus"], string> = {
    quote: "Quote",
    paid: "Paid",
    sent_to_sinalite: "Sent to SinaLite",
    in_production: "In production",
    shipped: "Shipped",
    delivered: "Delivered",
    on_hold: "On hold",
    cancelled: "Cancelled",
  };
  return labels[status] ?? status;
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string }>;
}) {
  if (!isStorefrontEnabled()) notFound();

  const { returnTo } = await searchParams;
  const customer = await getCurrentCustomer();

  if (!customer) {
    return (
      <Container>
        <div className="mx-auto max-w-2xl">
          <p className="mb-2 font-mono text-sm text-muted-foreground">
            Your account
          </p>
          <Heading as="h1">Account</Heading>
          <p className="mb-8 text-muted-foreground">
            Sign in to view your orders, or create an account to place your
            first order.
          </p>
          <AccountAuth returnTo={returnTo ?? "/account"} />
        </div>
      </Container>
    );
  }

  const orders = await getMyOrders(customer);

  return (
    <Container>
      <div className="mx-auto max-w-3xl">
        <p className="mb-2 font-mono text-sm text-muted-foreground">
          Your account
        </p>
        <Heading as="h1">My Account</Heading>
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-5">
          <div>
            <p className="font-medium text-foreground">{customer.name}</p>
            <p className="text-sm text-muted-foreground">{customer.email}</p>
          </div>
          <LogoutButton />
        </div>

        <Heading as="h2">My orders</Heading>
        {orders.length === 0 ? (
          <p className="text-muted-foreground">
            You have no orders yet.{" "}
            <a
              className="underline decoration-primary decoration-2 underline-offset-4"
              href="/print-products"
            >
              Browse print products
            </a>{" "}
            to get started.
          </p>
        ) : (
          <ul className="grid gap-4">
            {orders.map((order) => (
              <li
                key={order.id}
                className="rounded-xl border bg-card p-4 sm:p-5"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-mono font-semibold text-foreground">
                      {order.orderNumber}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {new Date(order.createdAt).toLocaleDateString("en-CA", {
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                      })}
                      {" · "}
                      {order.items.length}{" "}
                      {order.items.length === 1 ? "item" : "items"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-mono font-semibold text-foreground">
                      ${(order.totals?.total ?? 0).toFixed(2)} CAD
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {statusLabel(order.jobStatus)}
                    </p>
                  </div>
                </div>
                {order.wavePdfUrl ? (
                  <div className="mt-3">
                    <a
                      href={order.wavePdfUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
                    >
                      Download invoice (PDF)
                    </a>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Container>
  );
}
