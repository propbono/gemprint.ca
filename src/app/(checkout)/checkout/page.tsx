import { CheckoutForm } from "@/components/checkout/checkout-form";
import { CheckoutHeader } from "@/components/checkout/checkout-header";
import { DEFAULT_SHIPPING_PRICING } from "@/lib/checkout";
import { getCurrentCustomer, getSavedAddresses } from "@/lib/customer-auth";
import { getPaymentMethodOptions } from "@/lib/payments/registry";
import { getPricing } from "@/lib/payload-data";
import { isStorefrontEnabled } from "@/lib/storefront";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (!isStorefrontEnabled()) notFound();
  return {
    title: "Checkout",
    description: "Review your order and enter your shipping details.",
    alternates: { canonical: "/checkout" },
  };
}

export default async function CheckoutPage() {
  if (!isStorefrontEnabled()) notFound();

  const customer = await getCurrentCustomer();
  const saved = customer ? await getSavedAddresses(customer) : null;
  const pricing = await getPricing();
  const paymentMethods = getPaymentMethodOptions();

  return (
    <>
      <CheckoutHeader backHref="/cart" backLabel="Back to cart" />
      <div className="mx-auto max-w-7xl px-4 py-8 md:px-6 md:py-12">
        {!customer ? (
          <div className="mx-auto max-w-xl rounded-2xl border p-8 text-center">
            <h1 className="text-2xl font-bold tracking-tight">Checkout</h1>
            <p className="mt-2 text-muted-foreground">
              You need an account to place an order. Sign in or create an
              account, then resume your checkout.
            </p>
            <Link
              href="/account?returnTo=/checkout"
              className="mt-6 inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
            >
              Sign in or create an account
            </Link>
          </div>
        ) : (
          <CheckoutForm
            customer={{
              name: customer.name,
              email: customer.email,
              phone: customer.phone ?? "",
            }}
            savedShipping={saved?.shipping ?? null}
            savedBilling={saved?.billing ?? null}
            shippingPricing={pricing ?? DEFAULT_SHIPPING_PRICING}
            paymentMethods={paymentMethods}
          />
        )}
      </div>
    </>
  );
}
