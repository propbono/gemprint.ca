import { JsonLd } from "@/components/json-ld";
import { PrintProductsPage } from "@/components/print-products/print-products-page";
import { firstQueryValue } from "@/lib/query-params";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import { ogImageUrl } from "@/utils/ogImageUrl";
import { unstable_noStore } from "next/cache";
import { redirect } from "next/navigation";

export async function generateMetadata() {
  const pageTitle = "Print products | Gemprint Toronto";
  const title = pageTitle;
  const description =
    "Browse business cards, flyers, postcards, brochures, banners and real estate signs from Gemprint Toronto. Compare formats and configure a print order.";

  const img = "/images/brochures/brochures_1.jpg";

  return {
    title: { absolute: pageTitle },
    description,
    alternates: {
      canonical: "/print-products",
    },
    openGraph: {
      title,
      description,
      images: [
        {
          url: ogImageUrl({ title, description, img }),
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [ogImageUrl({ title, description })],
    },
  };
}

/**
 * Print products index (rebuild kit v3): the pure browse page — live catalogue
 * categories with real format counts and `fromPrice`, plus ItemList/Breadcrumb
 * JSON-LD. Search lives on `/search`; an old `/print-products?q=…` link is
 * redirected there (query preserved).
 */
async function StorefrontPrintProducts() {
  unstable_noStore();
  const catalog = await getStorefrontCatalog();

  const baseUrl = "https://gemprint.ca";
  const BREADCRUMB_LD_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: baseUrl },
      {
        "@type": "ListItem",
        position: 2,
        name: "Print products",
        item: `${baseUrl}/print-products`,
      },
    ],
  };
  const CATEGORY_LIST_LD_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "Print products",
    itemListElement: catalog.map((category, index) => ({
      "@type": "ListItem",
      position: index + 1,
      item: {
        "@type": "CollectionPage",
        name: category.name,
        url: `${baseUrl}/print-products/${category.slug}`,
      },
    })),
  };

  return (
    <>
      <PrintProductsPage categories={catalog} />
      <JsonLd id="schema-breadcrumb" data={BREADCRUMB_LD_SCHEMA} />
      {catalog.length > 0 && (
        <JsonLd id="schema-categories" data={CATEGORY_LIST_LD_SCHEMA} />
      )}
    </>
  );
}

export default async function PrintProducts({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const params = await searchParams;
  // Safe duplicate-param parse (`?q=a&q=b` → first value) — never `.trim()` an
  // array. Old search links land here; send them to the `/search` results page.
  const q = firstQueryValue(params.q).trim();
  if (q) redirect(`/search?q=${encodeURIComponent(q)}`);
  return await StorefrontPrintProducts();
}
