import {
  CategoryPage,
  type CategoryPageCard,
} from "@/components/category/category-page";
import { Container } from "@/components/container";
import { CustomerTestimonials } from "@/components/customer-testimonials";
import { Heading } from "@/components/heading";
import { JsonLd } from "@/components/json-ld";
import { ProductsCarousel } from "@/components/products";
import { RequestQuoteButton } from "@/components/request-quote-btn";
import { Section } from "@/components/section";
import { SectionHeader } from "@/components/section-header";
import { Button } from "@/components/ui";
import { AspectRatio } from "@/components/ui/aspect-ratio";
import { CATEGORY_BLURBS } from "@/lib/catalog";
import { getCategoryContent, resolveConfigSeed } from "@/lib/category-content";
import { getActiveProductsByCategory, getPricing } from "@/lib/payload-data";
import {
  DEFAULT_MARKUP,
  isStorefrontEnabled,
  productFromPrice,
} from "@/lib/storefront";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import {
  CATEGORIES,
  CATEGORY_LOCAL_DESCRIPTIONS,
  CATEGORY_LOCAL_PHRASES,
  PRODUCTS,
  TESTIMONIALS,
} from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import type { CategorySlug, Product } from "@/utils/tempt-types";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";

const cta1 = "See available products";
const cta2 = "Learn More";

function EmptyProducts() {
  return (
    <div className="text-center">
      <p className="text-lg text-gray-500">
        We are adding more products. In the meantime{" "}
        <RequestQuoteButton
          text="Email us"
          variant="link"
          className="text-lg"
        />{" "}
        for a quote.
      </p>
    </div>
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: CategorySlug }>;
}) {
  const { category } = await params;

  const categoryInfo = CATEGORIES.find((cat) => cat.category === category);

  if (!categoryInfo) notFound();

  const storefrontContent = isStorefrontEnabled()
    ? getCategoryContent(category)
    : null;
  const title = storefrontContent
    ? `${storefrontContent.title} printed in Toronto`
    : `${CATEGORY_LOCAL_PHRASES[category] ?? categoryInfo.name} Toronto`;
  const description =
    storefrontContent?.description ??
    CATEGORY_LOCAL_DESCRIPTIONS[category] ??
    categoryInfo.description;
  const img = `${process.env.NEXT_PUBLIC_BASE_URL}${categoryInfo.images[0].href.replace(/\.webp$/, ".jpg")}`;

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
 * Storefront-flag category page (rebuild kit v2): live Payload catalogue with
 * live `fromPrice`, kit v2 editorial copy/hero banners, config seeds only when
 * the kit seed maps to real option ids.
 */
async function StorefrontCategory({
  category,
  categoryInfo,
}: {
  category: CategorySlug;
  categoryInfo: CategoryInfo;
}) {
  const [catalog, pricing] = await Promise.all([
    getStorefrontCatalog(),
    getPricing(),
  ]);
  const defaultMarkup = pricing?.defaultMarkup ?? DEFAULT_MARKUP;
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
      const fromPrice = productFromPrice(product, defaultMarkup);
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
        image: copy?.image ?? product.image ?? content.heroImage,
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

  if (isStorefrontEnabled()) {
    return await StorefrontCategory({ category, categoryInfo });
  }

  const localPhrase = CATEGORY_LOCAL_PHRASES[category] ?? categoryInfo.name;

  const products: Product[] = PRODUCTS.filter(
    (product) => product.category === category
  );

  const storefrontEnabled = isStorefrontEnabled();
  const [catalogProducts, pricing] = storefrontEnabled
    ? await Promise.all([getActiveProductsByCategory(category), getPricing()])
    : [[], null];

  const listedProducts = storefrontEnabled
    ? catalogProducts.map((product) => ({
        key: product.id,
        name: product.name,
        href: `/print-products/${category}/${product.slug}`,
        image: product.image ?? null,
        fromPrice: productFromPrice(
          product,
          pricing?.defaultMarkup ?? DEFAULT_MARKUP
        ),
      }))
    : [];

  const baseUrl = "https://gemprint.ca";
  const categoryUrl = `${baseUrl}/print-products/${categoryInfo.category}`;

  const BREADCRUMB_LD_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "Home",
        item: baseUrl,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "Print Products",
        item: `${baseUrl}/print-products`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: categoryInfo.name,
        item: categoryUrl,
      },
    ],
  };

  const productListItems = storefrontEnabled
    ? listedProducts.map((product, index) => ({
        "@type": "ListItem",
        position: index + 1,
        item: {
          "@type": "Product",
          name: product.name,
          url: `${baseUrl}${product.href}`,
          category: categoryInfo.name,
          brand: { "@type": "Brand", name: "Gemprint" },
          offers:
            product.fromPrice != null
              ? {
                  "@type": "Offer",
                  price: product.fromPrice,
                  priceCurrency: "CAD",
                  availability: "https://schema.org/InStock",
                }
              : undefined,
        },
      }))
    : products.map((product, index) => ({
        "@type": "ListItem",
        position: index + 1,
        item: {
          "@type": "Product",
          name: product.name,
          image: `${baseUrl}${product.image.href}`,
          category: categoryInfo.name,
          brand: { "@type": "Brand", name: "Gemprint" },
        },
      }));

  const PRODUCT_LIST_LD_SCHEMA = {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: `${categoryInfo.name} Products`,
    itemListElement: productListItems,
  };

  return (
    <>
      {/* Hero */}
      {storefrontEnabled ? (
        <>
          <Section className="bg-muted">
            <Container className="grid gap-8 lg:grid-cols-2 lg:items-center lg:gap-12 lg:pt-[var(--header-offset)]">
              <div className="flex flex-col items-start">
                <p className="mb-3 font-mono text-sm text-muted-foreground">
                  Print products
                </p>
                <Heading as="h1" className="mb-3">
                  {localPhrase} in Toronto
                </Heading>
                <p className="mb-8 max-w-[600px] text-muted-foreground md:text-xl/relaxed">
                  Serving Toronto & the GTA. {categoryInfo.description}
                </p>
                <div className="flex flex-wrap gap-4">
                  <Button variant="default" asChild>
                    <Link href="#products">{cta1}</Link>
                  </Button>
                  <Button variant="secondary" asChild>
                    <Link href="#features">{cta2}</Link>
                  </Button>
                </div>
              </div>
              <div className="relative">
                <span
                  aria-hidden="true"
                  className="absolute -left-3 -top-3 size-6 border-l-2 border-t-2 border-foreground/40"
                />
                <span
                  aria-hidden="true"
                  className="absolute -right-3 -top-3 size-6 border-r-2 border-t-2 border-foreground/40"
                />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-3 -left-3 size-6 border-b-2 border-l-2 border-foreground/40"
                />
                <span
                  aria-hidden="true"
                  className="absolute -bottom-3 -right-3 size-6 border-b-2 border-r-2 border-foreground/40"
                />
                <AspectRatio
                  ratio={4 / 3}
                  className="relative overflow-hidden rounded-2xl"
                >
                  <Image
                    alt={categoryInfo.images[0].alt}
                    className="h-full w-full object-cover transition duration-500 hover:scale-105"
                    height="310"
                    width="550"
                    src={categoryInfo.images[0].href}
                    sizes="(max-width: 768px) 100vw, 50vw"
                  />
                </AspectRatio>
              </div>
            </Container>
            {categoryInfo.images.length > 1 && (
              <Container className="grid grid-cols-2 gap-4 pb-8 pt-0 sm:gap-6">
                {categoryInfo.images.slice(1).map((image) => (
                  <AspectRatio
                    key={image.href}
                    ratio={16 / 9}
                    className="relative overflow-hidden rounded-xl"
                  >
                    <Image
                      alt={image.alt}
                      className="h-full w-full object-cover transition duration-500 hover:scale-105"
                      height="310"
                      width="550"
                      src={image.href}
                      sizes="(max-width: 768px) 50vw, 25vw"
                    />
                  </AspectRatio>
                ))}
              </Container>
            )}
          </Section>
        </>
      ) : (
        <>
          <Section className="gradient-primary flex w-full xl:min-h-[70vh] xl:items-center">
            <Container className="grid grid-cols-1 gap-4 lg:grid-cols-3 lg:pt-[var(--header-offset)]">
              <div className="col-span-1 flex flex-col items-start md:col-span-2">
                <Heading as="h1" className="mb-3 lg:mb-3">
                  {localPhrase} in Toronto
                </Heading>
                <p className="mb-8 max-w-[600px] text-muted-foreground md:text-xl/relaxed lg:text-base/relaxed xl:text-xl/relaxed">
                  Serving Toronto & the GTA. {categoryInfo.description}
                </p>
                <div className="flex gap-4">
                  <Button variant="default" asChild>
                    <Link href="#products">{cta1}</Link>
                  </Button>
                  <Button variant="secondary" asChild>
                    <Link href="#features">{cta2}</Link>
                  </Button>
                </div>
              </div>
              <div className="col-span-1">
                <AspectRatio
                  ratio={16 / 9}
                  className="relative overflow-hidden rounded-md"
                >
                  <Image
                    alt={categoryInfo.images[0].alt}
                    className="h-full w-full object-cover transition duration-500 hover:scale-105"
                    height="310"
                    width="550"
                    src={categoryInfo.images[0].href}
                    sizes="(max-width: 768px) 100vw, 50vw"
                  />
                </AspectRatio>
              </div>
              <div className="col-span-1 hidden sm:block  md:col-span-2 lg:col-span-1 lg:col-start-2">
                <AspectRatio
                  ratio={16 / 9}
                  className="relative overflow-hidden rounded-md"
                >
                  <Image
                    alt={categoryInfo.images[1].alt}
                    className="h-full w-full object-cover transition duration-500 hover:scale-105"
                    height="310"
                    width="550"
                    src={categoryInfo.images[1].href}
                    sizes="(max-width: 768px) 100vw, 50vw"
                  />
                </AspectRatio>
              </div>
              <div className="col-span-1 hidden sm:block">
                <AspectRatio
                  ratio={16 / 9}
                  className="relative overflow-hidden rounded-md"
                >
                  <Image
                    alt={categoryInfo.images[2].alt}
                    className="h-full w-full object-cover transition duration-500 hover:scale-105"
                    height="310"
                    width="550"
                    src={categoryInfo.images[2].href}
                    sizes="(max-width: 768px) 100vw, 50vw"
                  />
                </AspectRatio>
              </div>
            </Container>
          </Section>
          <div className="border-bottom" />
        </>
      )}
      {/* Products Features */}
      <Section id="features">
        <Container className="grid items-center gap-4 lg:py-6">
          <SectionHeader>
            <Heading as="h2">{categoryInfo.features.heading}</Heading>
            <Heading as="p">{categoryInfo.features.subheading}</Heading>
          </SectionHeader>
          <div className="mx-auto grid w-full max-w-3xl items-start gap-4 sm:grid-cols-2 md:gap-6 lg:max-w-5xl lg:grid-cols-3">
            {categoryInfo.features.items.map((feature) => (
              <div
                key={feature.title}
                className={
                  storefrontEnabled
                    ? "rounded-xl border bg-card p-6 transition-colors hover:border-primary/40"
                    : "grid gap-1"
                }
              >
                <Heading as="h3" className="mb-2">
                  {feature.title}
                </Heading>
                <p className="text-sm text-muted-foreground">
                  {feature.content}
                </p>
              </div>
            ))}
          </div>
        </Container>
      </Section>
      {/* Testimonials */}
      <CustomerTestimonials testimonials={TESTIMONIALS} />
      <Section id="products">
        <Container>
          <SectionHeader>
            <Heading as="h2">Products</Heading>
          </SectionHeader>
          {storefrontEnabled ? (
            listedProducts.length > 0 ? (
              <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
                {listedProducts.map((product) => (
                  <Link
                    key={product.key}
                    href={product.href}
                    className="group overflow-hidden rounded-xl border bg-card transition-colors hover:border-primary/40"
                  >
                    {product.image && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={product.image}
                        alt={product.name}
                        className="aspect-[4/3] w-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                    )}
                    <div className="p-6">
                      <h3 className="mb-2 text-lg font-bold tracking-tight text-foreground">
                        {product.name}
                      </h3>
                      <p className="font-mono text-sm text-muted-foreground">
                        {product.fromPrice != null
                          ? `From $${product.fromPrice.toFixed(2)}`
                          : "Price on request"}
                      </p>
                    </div>
                  </Link>
                ))}
              </div>
            ) : (
              <EmptyProducts />
            )
          ) : products.length > 0 ? (
            <div className="flex justify-center">
              <ProductsCarousel products={products} />
            </div>
          ) : (
            <EmptyProducts />
          )}
        </Container>
      </Section>
      <JsonLd id="schema-breadcrumb" data={BREADCRUMB_LD_SCHEMA} />
      {productListItems.length > 0 && (
        <JsonLd id="schema-products" data={PRODUCT_LIST_LD_SCHEMA} />
      )}
    </>
  );
}
