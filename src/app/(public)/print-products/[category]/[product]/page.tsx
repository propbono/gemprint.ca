import { JsonLd } from "@/components/json-ld";
import { ProductConfigurator } from "@/components/product-configurator/product-configurator";
import { ProductGallery } from "@/components/rebuild-ui";
import {
  getActiveProductBySlug,
  getActiveProductsByCategory,
  getPricing,
} from "@/lib/payload-data";
import {
  DEFAULT_MARKUP,
  type StorefrontProduct,
  isStorefrontEnabled,
  productFromPrice,
} from "@/lib/storefront";
import type { Product } from "@/payload-types";
import { FAQ_ITEMS } from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LuClock, LuFileCheck2, LuMapPin } from "react-icons/lu";

export const dynamic = "force-dynamic";

const BASE_URL = "https://gemprint.ca";

/** Extra gallery angles for the categories that have dedicated photography. */
const GALLERY_IMAGES: Record<string, string[]> = {
  "business-cards": [
    "/images/products/business-cards.webp",
    "/images/products/business-cards-detail.webp",
    "/images/products/business-cards-flatlay.webp",
    "/images/products/business-cards-hand.webp",
  ],
};

const TRUST_CHIPS = [
  { icon: LuFileCheck2, label: "Free file check" },
  { icon: LuClock, label: "Next-day rush" },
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
  if (product.name.length > categoryName.length) {
    const prefix = `${categoryName} `;
    if (product.name.startsWith(prefix)) {
      return product.name.slice(prefix.length).trim();
    }
  }
  return null;
}

function galleryImagesFor(product: Product, categorySlug: string): string[] {
  const primary = product.image ?? null;
  const extras = GALLERY_IMAGES[categorySlug] ?? [];
  return [primary, ...extras].filter(
    (source, index, all): source is string =>
      typeof source === "string" && all.indexOf(source) === index
  );
}

/** Related products degrade to an empty list when the data layer is missing. */
async function relatedProducts(categorySlug: string): Promise<Product[]> {
  try {
    return await getActiveProductsByCategory(categorySlug);
  } catch {
    return [];
  }
}

function SpecsSection({ product }: { product: StorefrontProduct }) {
  const groups = (product.optionGroups ?? []).filter(
    (group) => group.group !== "qty"
  );
  return (
    <section aria-labelledby="product-specs-title">
      <h2 id="product-specs-title" className="text-xl font-bold tracking-tight">
        Specifications
      </h2>
      <dl className="mt-4 grid gap-3 text-sm">
        {groups.map((group) => (
          <div
            key={group.group}
            className="flex flex-col gap-1 border-b border-foreground/10 pb-3"
          >
            <dt className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
              {group.label ?? group.group}
            </dt>
            <dd className="text-foreground">
              {(group.values ?? []).map((option) => option.value).join(" · ")}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function FaqSection() {
  return (
    <section aria-labelledby="product-faq-title">
      <h2 id="product-faq-title" className="text-xl font-bold tracking-tight">
        FAQ
      </h2>
      <dl className="mt-4 grid gap-4">
        {FAQ_ITEMS.slice(0, 3).map((item) => (
          <div key={item.title} className="flex flex-col gap-1">
            <dt className="font-medium text-foreground">{item.title}</dt>
            <dd className="text-sm leading-relaxed text-muted-foreground">
              {item.text}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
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
      <h1 className="text-4xl font-bold tracking-tight md:text-5xl">
        {product.name} — Printing in Toronto
      </h1>
      {product.description && (
        <p className="max-w-[36rem] text-lg leading-relaxed text-muted-foreground text-pretty">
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

function RelatedProducts({
  products,
  categorySlug,
  defaultMarkup,
  fallbackImage,
}: {
  products: Product[];
  categorySlug: string;
  defaultMarkup: number;
  fallbackImage: string | null;
}) {
  if (products.length === 0) return null;
  return (
    <section
      aria-labelledby="related-products-title"
      className="flex flex-col gap-4 border-t pt-10"
    >
      <h2
        id="related-products-title"
        className="text-xl font-bold tracking-tight"
      >
        Customers also order
      </h2>
      <ul className="-mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-2 md:mx-0 md:grid md:grid-cols-2 md:overflow-visible md:px-0 lg:grid-cols-4">
        {products.slice(0, 4).map((relatedProduct) => {
          const relatedPrice = productFromPrice(relatedProduct, defaultMarkup);
          const relatedImage = relatedProduct.image ?? fallbackImage;
          return (
            <li
              key={relatedProduct.id}
              className="w-48 shrink-0 snap-start md:w-auto"
            >
              <Link
                href={`/print-products/${categorySlug}/${relatedProduct.slug}`}
                className="group flex flex-col gap-2"
              >
                <span className="relative block aspect-square overflow-hidden rounded-xl bg-muted ring-1 ring-border">
                  {relatedImage && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={relatedImage}
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                  )}
                </span>
                <span className="flex flex-col">
                  <span className="font-medium leading-snug">
                    {relatedProduct.name}
                  </span>
                  {relatedPrice != null ? (
                    <span className="text-sm text-muted-foreground">
                      from{" "}
                      <span className="font-medium text-foreground">
                        ${relatedPrice.toLocaleString("en-CA")}
                      </span>
                    </span>
                  ) : (
                    <span className="text-sm text-muted-foreground">
                      Price on request
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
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
  const defaultMarkup = pricing?.defaultMarkup ?? DEFAULT_MARKUP;
  const fromPrice = productFromPrice(product, defaultMarkup);
  const storefrontProduct = toStorefrontProduct(product);

  const categoryName = categoryOf(product)?.name ?? category;
  const productUrl = `${BASE_URL}/print-products/${category}/${slug}`;
  const description =
    product.description ??
    `Order ${product.name} online — premium printing for Toronto & the GTA.`;

  const finishLabel = finishLabelFor(product, categoryName);
  const galleryImages = galleryImagesFor(product, category);
  const related = (await relatedProducts(category)).filter(
    (candidate) => candidate.id !== product.id
  );
  const minQuantity = product.minQuantity ?? null;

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
      <div className="mx-auto flex max-w-7xl flex-col gap-6 px-4 py-8 pb-28 md:px-6 lg:pb-12">
        <nav aria-label="Breadcrumb" className="mb-2">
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

        <div className="grid gap-14 lg:grid-cols-[1.1fr_1fr]">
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
              productImage={product.image ?? galleryImages[0] ?? null}
              shippingSurcharge={product.shippingSurcharge ?? 0}
            />
          </div>
        </div>

        <div className="grid gap-10 border-t pt-10 lg:grid-cols-2">
          <SpecsSection product={storefrontProduct} />
          <FaqSection />
        </div>

        <RelatedProducts
          products={related}
          categorySlug={category}
          defaultMarkup={defaultMarkup}
          fallbackImage={galleryImages[0] ?? null}
        />
      </div>

      <JsonLd id="schema-breadcrumb" data={BREADCRUMB_LD} />
      <JsonLd id="schema-product" data={PRODUCT_LD} />
    </>
  );
}
