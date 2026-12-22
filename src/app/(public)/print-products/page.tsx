import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import { PrintProductsPage } from "@/components/print-products/print-products-page";
import { Section } from "@/components/section";
import { SectionHeader } from "@/components/section-header";
import { isStorefrontEnabled } from "@/lib/storefront";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import { CATEGORIES } from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import { AspectRatio } from "@radix-ui/react-aspect-ratio";
import Image from "next/image";
import Link from "next/link";
import { unstable_noStore } from "next/cache";
import { LuArrowRightCircle } from "react-icons/lu";

export async function generateMetadata() {
  const storefrontEnabled = isStorefrontEnabled();
  const pageTitle = storefrontEnabled
    ? "Print products | Gemprint Toronto"
    : "Print Products in Toronto";
  const title = storefrontEnabled ? pageTitle : `${pageTitle} | Gemprint`;
  const description = storefrontEnabled
    ? "Browse business cards, flyers, postcards, brochures, banners and real estate signs from Gemprint Toronto. Compare formats and configure a print order."
    : "Browse print products made in Toronto & the GTA — business cards, flyers, postcards, brochures, signs and more, with fast turnaround.";

  const img = `${process.env.NEXT_PUBLIC_BASE_URL}/images/brochures/brochures_1.jpg`;

  return {
    title: storefrontEnabled ? { absolute: pageTitle } : pageTitle,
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
 * Storefront-flag print products index (rebuild kit v3): live catalogue
 * categories with real format counts and `fromPrice`, the header's pill search
 * (`?q=…`) filtering server-side, and ItemList/Breadcrumb JSON-LD.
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
  if (isStorefrontEnabled()) {
    const { q } = await searchParams;
    return await StorefrontPrintProducts({ q });
  }

  const storefrontEnabled = isStorefrontEnabled();
  const categories = CATEGORIES.map((item) => ({
    slug: item.category,
    name: item.name,
    description: item.description,
    image: item.images[0].href || "/placeholder.svg",
    alt: item.images[0].alt,
  }));

  return (
    <Container>
      <Section>
        <SectionHeader>
          <Heading as="h1">Print Products in Toronto</Heading>

          <Heading as="p">
            Quality print solutions in Toronto and the GTA. From business cards
            to banners, we deliver exceptional materials that make your brand
            stand out.
          </Heading>
        </SectionHeader>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
          {categories.map((item) => (
            <Link
              href={`/print-products/${item.slug}`}
              key={item.slug}
              className={
                storefrontEnabled
                  ? "group relative overflow-hidden rounded-xl border bg-card transition-colors hover:border-primary/40"
                  : "group relative overflow-hidden rounded-lg border bg-background transition-all hover:shadow-lg"
              }
            >
              <AspectRatio ratio={4 / 3}>
                <Image
                  src={item.image}
                  alt={item.alt}
                  width={400}
                  height={300}
                  sizes="(max-width: 768px) 100vw, 50vw"
                  className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              </AspectRatio>
              <div className="p-6">
                <h2
                  className={
                    storefrontEnabled
                      ? "mb-2 text-2xl font-bold tracking-tight text-foreground"
                      : "text-2xl font-semibold mb-2"
                  }
                >
                  {item.name}
                </h2>
                <p className="mb-4 text-muted-foreground">{item.description}</p>
                <div className="flex items-center text-sm font-medium text-foreground">
                  Explore products
                  <LuArrowRightCircle className="ml-1 h-4 w-4 text-primary transition-transform group-hover:translate-x-1" />
                </div>
              </div>
            </Link>
          ))}
        </div>
      </Section>
    </Container>
  );
}
