import { CartView } from "@/components/cart";
import { NO_ENABLED_PAYMENT_METHODS_COPY } from "@/lib/payments/copy";
import { getEnabledPaymentMethodSummary } from "@/lib/payments/registry";
import { ogImageUrl } from "@/utils/ogImageUrl";
import type { Metadata } from "next";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const title = "Your Cart";
  const description =
    "Review the print products in your cart. Prices are re-quoted at checkout; HST and shipping are added at checkout.";
  return {
    title,
    description,
    alternates: { canonical: "/cart" },
    robots: { index: false },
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
  const paymentMethodsSummary =
    getEnabledPaymentMethodSummary() ?? NO_ENABLED_PAYMENT_METHODS_COPY;
  return (
    <div className="mx-auto flex max-w-7xl flex-col gap-8 px-4 py-8 md:px-6 md:py-12">
      <h1 className="text-4xl font-bold tracking-tight">Your cart</h1>
      <CartView paymentMethodsSummary={paymentMethodsSummary} />
    </div>
  );
}
