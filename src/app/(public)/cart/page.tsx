import { CartView } from "@/components/cart";
import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { isStorefrontEnabled } from "@/lib/storefront";
import { ogImageUrl } from "@/utils/ogImageUrl";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  if (!isStorefrontEnabled()) notFound();
  const title = "Your Cart";
  const description =
    "Review the print products in your cart. Prices are re-quoted at checkout; HST and shipping are added at checkout.";
  return {
    title,
    description,
    alternates: { canonical: "/cart" },
    openGraph: {
      title: `${title} | Gemprint`,
      description,
      images: [
        {
          url: ogImageUrl({ title, description }),
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
  };
}

export default function CartPage() {
  if (!isStorefrontEnabled()) notFound();

  return (
    <Container>
      <Heading as="h1">Your Cart</Heading>
      <CartView />
    </Container>
  );
}
