import { JsonLd } from "@/components/json-ld";
import { PrintProductsPage } from "@/components/print-products/print-products-page";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import { ogImageUrl } from "@/utils/ogImageUrl";
import { unstable_noStore } from "next/cache";

export async function generateMetadata() {
  const pageTitle = "Print products | Gemprint Toronto";
  const title = pageTitle;
  const description =
    "Browse business cards, flyers, postcards, brochures, banners and real estate signs from Gemprint Toronto. Compare formats and configure a print order.";

  const img = `${process.env.NEXT_PUBLIC_BASE_URL}/images/brochures/brochures_1.jpg`;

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
 * Print products index (rebuild kit v3): live catalogue categories with real
 * format counts and `fromPrice`, the header's pill search (`?q=…`) filtering
 * server-side, and ItemList/Breadcrumb JSON-LD.
 */
async function StorefrontPrintProducts({ q }: { q?: string }) {
  unstable_noStore();
  const catalog = await getStorefrontCatalog();
  const searchTerm = (q ?? "").trim();
  const query = searchTerm.toLowerCase();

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
      <PrintProductsPage
        categories={catalog}
        query={query}
        searchTerm={searchTerm}
      />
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
  searchParams: Promise<{ q?: string }>;
}) {
  const { q } = await searchParams;
  return await StorefrontPrintProducts({ q });
}
