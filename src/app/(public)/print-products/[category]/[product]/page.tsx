import { JsonLd } from "@/components/json-ld";
import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import { ProductDetails } from "@/components/product-details";
import { ShopByProduct } from "@/components/rebuild-hero/shop-by-product";
import { ProductGallery } from "@/components/rebuild-ui";
import type { CatalogCategory } from "@/lib/catalog";
import { resolveDesignFee } from "@/lib/design-service";
import { getActiveProductBySlug, getPricing } from "@/lib/payload-data";
import { productFromPriceWithRows } from "@/lib/prices/storefront-prices";
import {
  galleryImagesFor,
  imageSizeFor,
  primaryImageFor,
} from "@/lib/product-images";
import {
  DEFAULT_MARKUP,
  type StorefrontProduct,
  isStorefrontEnabled,
} from "@/lib/storefront";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import type { Product } from "@/payload-types";
import { FAQ_ITEMS } from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LuClock, LuFileCheck2, LuMapPin } from "react-icons/lu";

export const dynamic = "force-dynamic";

const BASE_URL = "https://gemprint.ca";

const TRUST_CHIPS = [
  { icon: LuFileCheck2, label: "Free file check" },
  { icon: LuClock, label: "Rush options available" },
  { icon: LuMapPin, label: "Free Toronto pickup" },
];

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

function finishLabelFor(product: Product, categoryName: string): string | null {
  if (product.paperFinish) return product.paperFinish;
  if (product.name.length > categoryName.length) {
    const prefix = `${categoryName} `;
    if (product.name.startsWith(prefix)) {
      return product.name.slice(prefix.length).trim();
    }
  }
  return null;
}

function ProductHeader({
  product,
  categoryName,
  fromPrice,
  minQuantity,
}: {
  product: Product;
  categoryName: string;
  fromPrice: number | null;
  minQuantity: number | null;
}) {
  return (
    <header className="flex flex-col gap-3">
      <p className="font-mono text-xs font-bold uppercase tracking-[0.16em] text-muted-foreground">
        {categoryName}
      </p>
      <h1 className="text-4xl font-bold tracking-tight text-balance md:text-5xl">
        {product.name}{" "}
        <span className="whitespace-nowrap">— Printing in Toronto</span>
      </h1>
      {product.description && (
        <p className="text-lg leading-relaxed text-muted-foreground text-pretty">
          {product.description}
        </p>
      )}
      <p className="text-sm">
        {fromPrice != null ? (
          <>
            From{" "}
            <span className="font-bold">
              ${fromPrice.toLocaleString("en-CA")}
            </span>
            {minQuantity != null && (
              <>
                {" "}
                for {minQuantity.toLocaleString("en-CA")}{" "}
                {categoryName.toLowerCase()}
              </>
            )}
          </>
        ) : (
          "Price on request"
        )}
      </p>
      <ul className="flex flex-wrap gap-x-5 gap-y-2 pt-1 text-sm text-muted-foreground">
        {TRUST_CHIPS.map(({ icon: Icon, label }) => (
          <li key={label} className="flex items-center gap-1.5">
            <Icon className="size-4 text-foreground" aria-hidden="true" />
            {label}
          </li>
        ))}
      </ul>
    </header>
  );
}

function breadcrumbLd(args: {
  category: string;
  categoryName: string;
  productName: string;
  productUrl: string;
}) {
  return {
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
        name: args.categoryName,
        item: `${BASE_URL}/print-products/${args.category}`,
      },
      {
        "@type": "ListItem",
        position: 4,
        name: args.productName,
        item: args.productUrl,
      },
    ],
  };
}

function productLd(args: {
  name: string;
  description: string;
  image: string | null;
  fromPrice: number | null;
  productUrl: string;
}) {
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    name: args.name,
    description: args.description,
    image: args.image ?? undefined,
    brand: { "@type": "Brand", name: "Gemprint" },
    offers:
      args.fromPrice != null
        ? {
            "@type": "Offer",
            price: args.fromPrice,
            priceCurrency: "CAD",
            availability: "https://schema.org/InStock",
            url: args.productUrl,
          }
        : undefined,
  };
}

export async function generateMetadata({ params }: { params: Params }) {
  if (!isStorefrontEnabled()) notFound();
  const { category, product: slug } = await params;
  const product = await getActiveProductBySlug(slug);
  if (!product || categoryOf(product)?.slug !== category) notFound();

  const title = `${product.name} — Printing in Toronto`;
  const description =
    product.description ??
    `Order ${product.name} online — premium printing for Toronto & the GTA. Configure your options for a live price.`;
  const kitImage = primaryImageFor({
    slug: product.slug,
    categorySlug: category,
    image: product.image,
  });
  const ogImage = kitImage ?? ogImageUrl({ title, description });
  const ogImageSize = kitImage
    ? imageSizeFor(kitImage)
    : { width: 1200, height: 630 };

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
          url: ogImage,
          ...(ogImageSize ?? {}),
          alt: title,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: `${title} | Gemprint`,
      description,
      images: [ogImage],
    },
  } satisfies Metadata;
}

/**
 * The product's "from" price from the catalogue (built from the stored price
 * matrix, with the basePrice fallback applied); falls back to the basePrice
 * formula if the product is not in the catalogue.
 */
function fromPriceForProduct(
  product: Product,
  catalog: CatalogCategory[],
  defaultMarkup: number
): number | null {
  const catalogProduct = catalog
    .flatMap((item) => item.products)
    .find((item) => item.id === product.id);
  if (catalogProduct && catalogProduct.fromPrice !== undefined) {
    return catalogProduct.fromPrice;
  }
  return productFromPriceWithRows(product, undefined, defaultMarkup);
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

  const [pricing, catalog] = await Promise.all([
    getPricing(),
    getStorefrontCatalog(),
  ]);
  const defaultMarkup = pricing?.defaultMarkup ?? DEFAULT_MARKUP;
  // The catalogue is built from the stored SinaLite price matrix (with the
  // basePrice fallback applied), so its per-product from-price is the same
  // value used on category cards, the mega menu and the home widgets.
  const fromPrice = fromPriceForProduct(product, catalog, defaultMarkup);
  const storefrontProduct = toStorefrontProduct(product);

  const categoryName = categoryOf(product)?.name ?? category;
  const productUrl = `${BASE_URL}/print-products/${category}/${slug}`;
  const description =
    product.description ??
    `Order ${product.name} online — premium printing for Toronto & the GTA.`;

  const finishLabel = finishLabelFor(product, categoryName);
  const designFee = resolveDesignFee(categoryOf(product));
  const galleryImages = galleryImagesFor({
    slug: product.slug ?? slug,
    categorySlug: category,
    image: product.image,
  });
  const primaryImage = galleryImages[0] ?? product.image ?? null;
  const minQuantity = product.minQuantity ?? null;

  const BREADCRUMB_LD = breadcrumbLd({
    category,
    categoryName,
    productName: product.name,
    productUrl,
  });
  const PRODUCT_LD = productLd({
    name: product.name,
    description,
    image: primaryImage,
    fromPrice,
    productUrl,
  });

  return (
    <>
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-6 pb-28 md:px-6 md:py-8 lg:pb-12">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1.5 text-sm text-muted-foreground">
            <li>
              <Link className="hover:text-foreground" href="/">
                Home
              </Link>
            </li>
            <li aria-hidden="true" className="text-muted-foreground/60">
              /
            </li>
            <li>
              <Link className="hover:text-foreground" href="/print-products">
                Print Products
              </Link>
            </li>
            <li aria-hidden="true" className="text-muted-foreground/60">
              /
            </li>
            <li>
              <Link
                className="hover:text-foreground"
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

        <div className="grid gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-14">
          <div className="lg:sticky lg:top-32 lg:self-start">
            {galleryImages.length > 0 && (
              <ProductGallery images={galleryImages} alt={product.name} />
            )}
          </div>

          <div className="flex flex-col gap-8">
            <ProductHeader
              product={product}
              categoryName={categoryName}
              fromPrice={fromPrice}
              minQuantity={minQuantity}
            />

            <ProductConfigurator
              productId={product.id}
              productName={product.name}
              productHref={`/print-products/${category}/${slug}`}
              productSlug={slug}
              categorySlug={categoryOf(product)?.slug ?? null}
              sinaLiteProductId={product.sinaLiteProductId}
              minQuantity={product.minQuantity}
              maxQuantity={product.maxQuantity}
              optionGroups={storefrontProduct.optionGroups ?? []}
              initialSelected={configSeed.options}
              initialQuantity={configSeed.quantity}
              finishLabel={finishLabel}
              productImage={primaryImage}
              shippingSurcharge={product.shippingSurcharge ?? 0}
              designFee={designFee}
            />
          </div>
        </div>
      </div>

      <div className="mx-auto max-w-7xl px-4 py-12 md:px-6 md:py-16">
        <ProductDetails
          productName={product.name}
          description={product.description ?? null}
          optionGroups={storefrontProduct.optionGroups ?? []}
          faqs={FAQ_ITEMS.slice(0, 3)}
        />
      </div>

      <section className="bg-muted">
        <div className="mx-auto max-w-7xl px-4 py-12 md:px-6">
          <ShopByProduct
            categories={catalog}
            title="More print categories"
            excludeSlug={category}
          />
        </div>
      </section>

      <JsonLd id="schema-breadcrumb" data={BREADCRUMB_LD} />
      <JsonLd id="schema-product" data={PRODUCT_LD} />
    </>
  );
}
