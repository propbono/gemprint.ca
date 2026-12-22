import { CartProvider } from "@/components/cart";
import { Footer } from "@/components/footer";
import { Header } from "@/components/header";
import { JsonLd } from "@/components/json-ld";
import { PostHogProvider } from "@/components/posthog-provider";
import { RebuildHeader } from "@/components/rebuild-header";
import type { RebuildHeaderCategory } from "@/components/rebuild-header/types";
import { Toaster } from "@/components/ui/toaster";
import { isStorefrontEnabled } from "@/lib/storefront";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import { cn } from "@/utils/cn";
import {
  DEFAULT_LD_SCHEMA,
  FOOTER_LINKS,
  HEADER_MENU_ITEMS,
} from "@/utils/constants";
import type { Metadata } from "next";
import { unstable_noStore } from "next/cache";
import { Ubuntu, Ubuntu_Mono } from "next/font/google";
import type { ReactNode } from "react";
import "../globals.css";
import { defaultMetadata } from "../metadata";

const ubuntu = Ubuntu({
  weight: ["300", "400", "500", "700"],
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu",
});

const ubuntuMono = Ubuntu_Mono({
  weight: ["400", "700"],
  display: "swap",
  style: "normal",
  subsets: ["latin"],
  variable: "--font-ubuntu-mono",
});

export const metadata: Metadata = defaultMetadata;

function toHeaderCategories(
  catalog: Awaited<ReturnType<typeof getStorefrontCatalog>>
): RebuildHeaderCategory[] {
  return catalog.map((category) => ({
    slug: category.slug,
    name: category.name,
    image: category.image,
    fromPrice: category.fromPrice,
    blurb: category.blurb,
    featured: category.featured,
    products: category.products.map((product) => ({
      slug: product.slug,
      name: product.name,
      description: product.description ?? category.blurb,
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
  const storefrontEnabled = isStorefrontEnabled();
  if (storefrontEnabled) {
    unstable_noStore();
  }
  const headerCategories = storefrontEnabled
    ? toHeaderCategories(await getStorefrontCatalog())
    : [];

  return (
    <html lang="en">
      <body
        className={cn(
          "layout-grid",
          ubuntu.className,
          storefrontEnabled && "rebuild",
          storefrontEnabled && ubuntu.variable,
          storefrontEnabled && ubuntuMono.variable
        )}
      >
        <PostHogProvider>
          <CartProvider>
            {storefrontEnabled ? (
              <RebuildHeader
                categories={headerCategories}
                storefrontEnabled={storefrontEnabled}
                className="header"
              />
            ) : (
              <Header
                menuItems={HEADER_MENU_ITEMS}
                storefrontEnabled={storefrontEnabled}
                className="header"
              />
            )}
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
