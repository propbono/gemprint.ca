import { CheckoutForm } from "@/components/checkout/checkout-form";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { Button } from "@/components/ui/button";
import { getCurrentCustomer, getSavedAddresses } from "@/lib/customer-auth";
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

  if (!customer) {
    return (
      <Container>
        <Heading as="h1">Checkout</Heading>
        <p className="mb-6 text-muted-foreground">
          You need an account to place an order. Sign in or create an account,
          then resume your checkout.
        </p>
        <Button asChild>
          <Link href="/account?returnTo=/checkout">
            Sign in or create an account
          </Link>
        </Button>
      </Container>
    );
  }

  const saved = await getSavedAddresses(customer);

  return (
    <Container>
      <Heading as="h1">Checkout</Heading>
      <CheckoutForm
        customer={{
          name: customer.name,
          email: customer.email,
          phone: customer.phone ?? "",
        }}
        savedShipping={saved.shipping}
        savedBilling={saved.billing}
      />
    </Container>
  );
}
