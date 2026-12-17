import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import { Section } from "@/components/section";
import { getActiveProductBySlug, getPricing } from "@/lib/payload-data";
import {
  DEFAULT_MARKUP,
  type StorefrontVariant,
  isStorefrontEnabled,
  productFromPrice,
} from "@/lib/storefront";
import type { Product } from "@/payload-types";
import { ogImageUrl } from "@/utils/ogImageUrl";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

export const dynamic = "force-dynamic";

const BASE_URL = "https://gemprint.ca";

const SEO_TITLES: Record<string, string> = {
  "business-cards": "Business Card Printing Toronto",
  postcards: "Postcard Printing Toronto",
  flyers: "Flyer Printing Toronto",
  brochures: "Brochure Printing Toronto",
  "yard-signs": "Yard Sign Printing Toronto",
  "vinyl-banners": "Vinyl Banner Printing Toronto",
  "ncr-forms": "NCR Form Printing Toronto",
};

function seoTitle(slug: string, name: string): string {
  return SEO_TITLES[slug] ?? `${name} Printing Toronto`;
}

function categoryOf(product: Product) {
  const category = product.category;
  if (typeof category === "number" || category == null) return null;
  return category;
}

function toStorefrontVariants(product: Product): StorefrontVariant[] {
  return (product.variants ?? []).map((variant) => ({
    name: variant.name,
    sinaLiteProductId: variant.sinaLiteProductId,
    basePrice: variant.basePrice,
    minQuantity: variant.minQuantity,
    maxQuantity: variant.maxQuantity,
    optionGroups: (variant.optionGroups ?? []).map((group) => ({
      group: group.group,
      label: group.label,
      values: (group.values ?? []).map((option) => ({
        optionId: option.optionId,
        value: option.value,
      })),
    })),
  }));
}

type Params = Promise<{ category: string; product: string }>;

export async function generateMetadata({ params }: { params: Params }) {
  if (!isStorefrontEnabled()) notFound();
  const { category, product: slug } = await params;
  const product = await getActiveProductBySlug(slug);
  if (!product || categoryOf(product)?.slug !== category) notFound();

  const title = seoTitle(product.slug, product.name);
  const description =
    product.description ??
    `Order ${product.name} online — premium printing for Toronto & the GTA. Configure your options for a live price.`;

  return {
    title,
    description,
    alternates: { canonical: `/print-products/${category}/${slug}` },
    openGraph: {
      title: `${title} | Gemprint`,
      description,
      url: `${BASE_URL}/print-products/${category}/${slug}`,
      images: [
        {
          url: ogImageUrl({ title, description }),
          width: 1200,
          height: 630,
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | Gemprint`,
      description,
      images: [ogImageUrl({ title, description })],
    },
  } satisfies Metadata;
}

export default async function ProductPage({ params }: { params: Params }) {
  if (!isStorefrontEnabled()) notFound();
  const { category, product: slug } = await params;

  const product = await getActiveProductBySlug(slug);
  if (!product || categoryOf(product)?.slug !== category) notFound();

  const pricing = await getPricing();
  const fromPrice = productFromPrice(
    product,
    pricing?.defaultMarkup ?? DEFAULT_MARKUP
  );

  const categoryName = categoryOf(product)?.name ?? category;
  const productUrl = `${BASE_URL}/print-products/${category}/${slug}`;
  const description =
    product.description ??
    `Order ${product.name} online — premium printing for Toronto & the GTA.`;

  const BREADCRUMB_LD = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: BASE_URL },
      {
        "@type": "ListItem",
        position: 2,
        name: "Print Products",
        item: `${BASE_URL}/print-products`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: categoryName,
        item: `${BASE_URL}/print-products/${category}`,
      },
      {
        "@type": "ListItem",
        position: 4,
        name: product.name,
        item: productUrl,
      },
    ],
  };

  const PRODUCT_LD = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    description,
    brand: { "@type": "Brand", name: "Gemprint" },
    offers:
      fromPrice != null
        ? {
            "@type": "Offer",
            price: fromPrice,
            priceCurrency: "CAD",
            availability: "https://schema.org/InStock",
            url: productUrl,
          }
        : undefined,
  };

  return (
    <>
      <Section>
        <Container>
          <nav
            aria-label="Breadcrumb"
            className="mb-6 text-sm text-muted-foreground"
          >
            <Link className="hover:underline" href="/">
              Home
            </Link>
            {" / "}
            <Link className="hover:underline" href="/print-products">
              Print Products
            </Link>
            {" / "}
            <Link
              className="hover:underline"
              href={`/print-products/${category}`}
            >
              {categoryName}
            </Link>
            {" / "}
            <span className="text-foreground">{product.name}</span>
          </nav>

          <Heading as="h1">{product.name}</Heading>
          <p className="mb-8 max-w-[600px] text-muted-foreground">
            High-quality {product.name} printing for Toronto &amp; the GTA.
            Configure your options below for a live price.
          </p>

          <ProductConfigurator
            productId={product.id}
            productName={product.name}
            productHref={`/print-products/${category}/${slug}`}
            categorySlug={categoryOf(product)?.slug ?? null}
            variants={toStorefrontVariants(product)}
          />
        </Container>
      </Section>

      <JsonLd id="schema-breadcrumb" data={BREADCRUMB_LD} />
      <JsonLd id="schema-product" data={PRODUCT_LD} />
    </>
  );
}
