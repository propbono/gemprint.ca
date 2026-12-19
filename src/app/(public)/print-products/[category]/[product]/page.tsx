import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import { Section } from "@/components/section";
import { getActiveProductBySlug, getPricing } from "@/lib/payload-data";
import {
  DEFAULT_MARKUP,
  type StorefrontProduct,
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

function categoryOf(product: Product) {
  const category = product.category;
  if (typeof category === "number" || category == null) return null;
  return category;
}

function toStorefrontProduct(product: Product): StorefrontProduct {
  return {
    id: product.id,
    name: product.name,
    slug: product.slug,
    sinaLiteProductId: product.sinaLiteProductId,
    basePrice: product.basePrice,
    minQuantity: product.minQuantity,
    maxQuantity: product.maxQuantity,
    markup: product.markup,
    optionGroups: (product.optionGroups ?? []).map((group) => ({
      group: group.group,
      label: group.label,
      values: (group.values ?? []).map((option) => ({
        optionId: option.optionId,
        value: option.value,
      })),
    })),
  };
}

type Params = Promise<{ category: string; product: string }>;

type ConfigSeed = {
  options?: Record<string, number>;
  quantity?: number | null;
};

function parseConfigSeed(raw: string | undefined): ConfigSeed {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed == null) return {};
    const record = parsed as Record<string, unknown>;
    const options: Record<string, number> = {};
    const optionsRaw = record.options;
    if (typeof optionsRaw === "object" && optionsRaw != null) {
      for (const [key, value] of Object.entries(
        optionsRaw as Record<string, unknown>
      )) {
        if (typeof value === "number" && Number.isFinite(value)) {
          options[key] = value;
        }
      }
    }
    const quantity =
      typeof record.quantity === "number" && Number.isFinite(record.quantity)
        ? record.quantity
        : null;
    return { options, quantity };
  } catch {
    return {};
  }
}

export async function generateMetadata({ params }: { params: Params }) {
  if (!isStorefrontEnabled()) notFound();
  const { category, product: slug } = await params;
  const product = await getActiveProductBySlug(slug);
  if (!product || categoryOf(product)?.slug !== category) notFound();

  const title = product.name;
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
          url: product.image ?? ogImageUrl({ title, description }),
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
      images: [product.image ?? ogImageUrl({ title, description })],
    },
  } satisfies Metadata;
}

export default async function ProductPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<{ config?: string }>;
}) {
  if (!isStorefrontEnabled()) notFound();
  const { category, product: slug } = await params;
  const { config: configParam } = await searchParams;
  const configSeed = parseConfigSeed(configParam);

  const product = await getActiveProductBySlug(slug);
  if (!product || categoryOf(product)?.slug !== category) notFound();

  const pricing = await getPricing();
  const fromPrice = productFromPrice(
    product,
    pricing?.defaultMarkup ?? DEFAULT_MARKUP
  );
  const storefrontProduct = toStorefrontProduct(product);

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
    image: product.image ?? undefined,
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
          <nav aria-label="Breadcrumb" className="mb-6">
            <ol className="flex flex-wrap items-center gap-2 text-sm">
              <li>
                <Link
                  className="text-muted-foreground transition-colors hover:text-primary"
                  href="/"
                >
                  Home
                </Link>
              </li>
              <li aria-hidden="true" className="text-muted-foreground/60">
                /
              </li>
              <li>
                <Link
                  className="text-muted-foreground transition-colors hover:text-primary"
                  href="/print-products"
                >
                  Print Products
                </Link>
              </li>
              <li aria-hidden="true" className="text-muted-foreground/60">
                /
              </li>
              <li>
                <Link
                  className="text-muted-foreground transition-colors hover:text-primary"
                  href={`/print-products/${category}`}
                >
                  {categoryName}
                </Link>
              </li>
              <li aria-hidden="true" className="text-muted-foreground/60">
                /
              </li>
              <li
                aria-current="page"
                className="truncate font-medium text-foreground"
              >
                {product.name}
              </li>
            </ol>
          </nav>

          <div className="grid gap-8 lg:grid-cols-2">
            {product.image && (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={product.image}
                alt={product.name}
                className="aspect-square w-full rounded-lg border object-cover"
              />
            )}
            <div>
              <Heading as="h1">{product.name}</Heading>
              <p className="mb-8 max-w-[600px] text-muted-foreground">
                Configure your options below for a live price.
              </p>
              <ProductConfigurator
                productId={product.id}
                productName={product.name}
                productHref={`/print-products/${category}/${slug}`}
                categorySlug={categoryOf(product)?.slug ?? null}
                sinaLiteProductId={product.sinaLiteProductId}
                minQuantity={product.minQuantity}
                maxQuantity={product.maxQuantity}
                optionGroups={storefrontProduct.optionGroups ?? []}
                initialSelected={configSeed.options}
                initialQuantity={configSeed.quantity}
              />
            </div>
          </div>
        </Container>
      </Section>

      <JsonLd id="schema-breadcrumb" data={BREADCRUMB_LD} />
      <JsonLd id="schema-product" data={PRODUCT_LD} />
    </>
  );
}
