import { AccountAuth } from "@/components/account/account-auth";
import { LogoutButton } from "@/components/account/logout-button";
import { VerifyEmailNotice } from "@/components/account/verify-email-notice";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import {
  formatOrderDate,
  jobStatusLabel,
  orderDetailHref,
} from "@/lib/account-orders";
import { getCurrentCustomer, getMyOrders } from "@/lib/customer-auth";
import { firstQueryValue } from "@/lib/query-params";
import type { Metadata } from "next";
import Link from "next/link";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  return {
    title: "Account",
    description: "Sign in to view your orders and account details.",
    alternates: { canonical: "/account" },
    robots: { index: false },
  };
}

export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const params = await searchParams;
  const returnTo = firstQueryValue(params.returnTo).trim() || undefined;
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

        {customer.emailVerified !== true && (
          <VerifyEmailNotice email={customer.email} />
        )}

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
            {orders.map((order) => {
              const orderNumber = order.orderNumber;
              return (
                <li
                  key={order.id}
                  className="relative rounded-xl border bg-card p-4 transition-colors hover:border-primary hover:bg-muted/30 focus-within:border-primary focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 sm:p-5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="font-mono font-semibold text-foreground">
                        {orderNumber ? (
                          <Link
                            prefetch={false}
                            href={orderDetailHref(orderNumber)}
                            className="rounded-sm underline-offset-4 hover:text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 after:absolute after:inset-0 after:rounded-xl after:content-['']"
                          >
                            {orderNumber}
                          </Link>
                        ) : (
                          `Order #${order.id}`
                        )}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {formatOrderDate(order.createdAt)}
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
                        {jobStatusLabel(order.jobStatus)}
                      </p>
                    </div>
                  </div>
                  <div className="relative z-10 mt-4 flex flex-wrap items-center justify-between gap-3">
                    {order.wavePdfUrl ? (
                      <a
                        href={order.wavePdfUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4"
                      >
                        Download invoice (PDF)
                      </a>
                    ) : (
                      <span />
                    )}
                    {orderNumber ? (
                      <Link
                        prefetch={false}
                        href={orderDetailHref(orderNumber)}
                        aria-label={`View details for order ${orderNumber}`}
                        className="inline-flex h-9 items-center rounded-md border px-4 text-sm font-medium text-foreground transition-colors hover:border-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                      >
                        View details <span aria-hidden="true">&rarr;</span>
                      </Link>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Container>
  );
}
