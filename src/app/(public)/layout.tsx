import { CartProvider } from "@/components/cart/cart-provider";
import { Footer } from "@/components/footer";
import { JsonLd } from "@/components/json-ld";
import { PostHogProvider } from "@/components/posthog-provider";
import { RebuildHeader } from "@/components/rebuild-header";
import { SearchCatalogueProvider } from "@/components/rebuild-header/search-catalogue";
import type { RebuildHeaderCategory } from "@/components/rebuild-header/types";
import { Toaster } from "@/components/ui/toaster";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import { cn } from "@/utils/cn";
import { DEFAULT_LD_SCHEMA, FOOTER_LINKS } from "@/utils/constants";
import type { Metadata } from "next";
import { Ubuntu, Ubuntu_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "../globals.css";
import { defaultMetadata } from "../metadata";

const ubuntu = Ubuntu({
  weight: ["400", "700"],
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu",
  preload: true,
});

const ubuntuMedium = Ubuntu({
  weight: "500",
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu-medium",
  preload: false,
});

const ubuntuMono = Ubuntu_Mono({
  weight: ["400", "700"],
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu-mono",
  preload: false,
});

export const metadata: Metadata = defaultMetadata;

/**
 * The catalogue shell is cacheable: the header no longer reads the session
 * cookie during SSR (`HeaderAccountProvider` fetches `/api/account/me` on the
 * client), so these pages can be served from the CDN / ISR cache. Operator
 * catalogue/pricing edits invalidate the home page and the `/print-products`
 * layout immediately via `revalidateStorefrontCache()` in the Payload hooks;
 * the marketing pages in this shell refresh on their own 5-minute window.
 * Routes that read per-request state (`/search` searchParams,
 * cart/checkout/account cookies) stay dynamic on their own.
 */
export const revalidate = 300;

function toHeaderCategories(
  catalog: Awaited<ReturnType<typeof getStorefrontCatalog>>
): RebuildHeaderCategory[] {
  return catalog.map((category) => ({
    slug: category.slug,
    name: category.name,
    description: category.description,
    image: category.image,
    fromPrice: category.fromPrice,
    blurb: category.blurb,
    featured: category.featured,
    products: category.products.map((product) => ({
      slug: product.slug,
      name: product.name,
      description: product.description,
      image: product.image ?? category.image,
      fromPrice: product.fromPrice ?? null,
    })),
  }));
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  const catalog = await getStorefrontCatalog();
  const headerCategories = toHeaderCategories(catalog);

  return (
    <html lang="en">
      <body
        className={cn(
          "layout-grid",
          ubuntu.className,
          ubuntu.variable,
          ubuntuMedium.variable,
          ubuntuMono.variable
        )}
      >
        <PostHogProvider>
          <CartProvider>
            <SearchCatalogueProvider categories={headerCategories}>
              <RebuildHeader categories={headerCategories} className="header" />
            </SearchCatalogueProvider>
            <main className="main">{children}</main>
            <Footer links={FOOTER_LINKS} className="footer" />
          </CartProvider>
          <Toaster />
        </PostHogProvider>
        <JsonLd id="schema-default" data={DEFAULT_LD_SCHEMA} />
      </body>
    </html>
  );
}
