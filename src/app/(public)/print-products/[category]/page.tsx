import {
  CategoryPage,
  type CategoryPageCard,
} from "@/components/category/category-page";
import { JsonLd } from "@/components/json-ld";
import { CATEGORY_BLURBS, categoryPageCardImage } from "@/lib/catalog";
import { getCategoryContent, resolveConfigSeed } from "@/lib/category-content";
import { merchantReturnPolicy } from "@/lib/product-structured-data";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import {
  CATEGORIES,
  CATEGORY_LOCAL_DESCRIPTIONS,
  CATEGORY_LOCAL_PHRASES,
} from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import type { CategorySlug } from "@/utils/tempt-types";
import { notFound } from "next/navigation";

const cta1 = "See available products";
const cta2 = "Learn More";

// Catalogue category pages are cacheable ISR: prerendered for every known
// storefront category and refreshed every 5 minutes (operator edits
// invalidate them immediately through the Payload hooks). Unknown slugs still
// 404 via notFound() in the page/metadata.
export const revalidate = 300;

export function generateStaticParams() {
  return CATEGORIES.map((category) => ({ category: category.category }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: CategorySlug }>;
}) {
  const { category } = await params;

  const categoryInfo = CATEGORIES.find((cat) => cat.category === category);

  if (!categoryInfo) notFound();

  const storefrontContent = getCategoryContent(category);
  const title = storefrontContent
    ? `${storefrontContent.title} printed in Toronto`
    : `${CATEGORY_LOCAL_PHRASES[category] ?? categoryInfo.name} Toronto`;
  const description =
    storefrontContent?.description ??
    CATEGORY_LOCAL_DESCRIPTIONS[category] ??
    categoryInfo.description;
  // `/api/og` only accepts same-origin local image paths, so pass the pathname
  // (not an absolute URL) for the category's background image.
  const img = categoryInfo.images[0].href.replace(/\.webp$/, ".jpg");

  return {
    title,
    description,
    alternates: {
      canonical: `/print-products/${category}`,
    },
    openGraph: {
      title: `${title} | Gemprint`,
      description,
      url: `https://gemprint.ca/print-products/${category}`,
      images: [
        {
          url: ogImageUrl({ title, description, cta1, cta2 }),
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
      images: [ogImageUrl({ title, description, cta1, cta2, img })],
    },
  };
}

type CategoryInfo = (typeof CATEGORIES)[number];

/**
 * Category page (rebuild kit v2): live Payload catalogue with live `fromPrice`,
 * kit v2 editorial copy/hero banners, config seeds only when the kit seed maps
 * to real option ids.
 */
async function StorefrontCategory({
  category,
  categoryInfo,
}: {
  category: CategorySlug;
  categoryInfo: CategoryInfo;
}) {
  const catalog = await getStorefrontCatalog();
  const catalogCategory = catalog.find((item) => item.slug === category);
  const kitContent = getCategoryContent(category);
  const title =
    kitContent?.title ??
    catalogCategory?.name ??
    CATEGORY_LOCAL_PHRASES[category] ??
    categoryInfo.name;
  const content = {
    eyebrow:
      kitContent?.eyebrow ?? CATEGORY_BLURBS[category] ?? "Print products",
    description:
      kitContent?.description ??
      CATEGORY_LOCAL_DESCRIPTIONS[category] ??
      categoryInfo.description,
    heroImage:
      kitContent?.heroImage ??
      categoryInfo.images[0]?.href ??
      "/images/hero.webp",
    featureTitle: kitContent?.featureTitle ?? categoryInfo.name,
    featureDescription:
      kitContent?.featureDescription ?? categoryInfo.features.subheading,
  };

  const cards: CategoryPageCard[] = (catalogCategory?.products ?? []).map(
    (product) => {
      const copy = kitContent?.cardCopy?.[product.slug];
      // Catalogue products already carry the stored-price cheapest (with the
      // basePrice fallback applied) from `buildCatalog`.
      const fromPrice = product.fromPrice ?? null;
      const seed = copy?.seed ? resolveConfigSeed(product, copy.seed) : null;
      const baseHref = `/print-products/${category}/${product.slug}`;
      const href = seed
        ? `${baseHref}?config=${encodeURIComponent(
            JSON.stringify({ options: seed, quantity: null })
          )}`
        : baseHref;
      return {
        key: product.id,
        title: product.name,
        description:
          copy?.description ??
          product.description ??
          CATEGORY_BLURBS[category] ??
          content.description,
        image: categoryPageCardImage({
          copyImage: copy?.image,
          slug: product.slug,
          categorySlug: category,
          image: product.image,
          fallbackImage: content.heroImage,
        }),
        fromPrice,
        href,
      };
    }
  );

  const baseUrl = "https://gemprint.ca";
  const categoryUrl = `${baseUrl}/print-products/${category}`;
  const BREADCRUMB_LD_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: baseUrl },
      {
        "@type": "ListItem",
        position: 2,
        name: "Print Products",
        item: `${baseUrl}/print-products`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: title,
        item: categoryUrl,
      },
    ],
  };
  const productListItems = cards.map((card, index) => ({
    "@type": "ListItem",
    position: index + 1,
    item: {
      "@type": "Product",
      name: card.title,
      url: `${baseUrl}${card.href.split("?")[0]}`,
      category: title,
      brand: { "@type": "Brand", name: "Gemprint" },
      offers:
        card.fromPrice != null
          ? {
              "@type": "Offer",
              price: card.fromPrice,
              priceCurrency: "CAD",
              availability: "https://schema.org/InStock",
              hasMerchantReturnPolicy: merchantReturnPolicy(),
            }
          : undefined,
    },
  }));
  const PRODUCT_LIST_LD_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `${title} Products`,
    itemListElement: productListItems,
  };

  return (
    <>
      <CategoryPage
        slug={category}
        title={title}
        content={content}
        cards={cards}
        railCategories={catalog}
      />
      <JsonLd id="schema-breadcrumb" data={BREADCRUMB_LD_SCHEMA} />
      {productListItems.length > 0 && (
        <JsonLd id="schema-products" data={PRODUCT_LIST_LD_SCHEMA} />
      )}
    </>
  );
}

export default async function Category({
  params,
}: {
  params: Promise<{ category: CategorySlug }>;
}) {
  const { category } = await params;

  const categoryInfo = CATEGORIES.find((cat) => cat.category === category);

  if (!categoryInfo) notFound();

  return await StorefrontCategory({ category, categoryInfo });
}
