import { Container } from "@/components/container";
import { Heading } from "@/components/heading";
import { Section } from "@/components/section";
import { SectionHeader } from "@/components/section-header";
import { isStorefrontEnabled } from "@/lib/storefront";
import { getStorefrontCatalog } from "@/lib/storefront-catalog";
import { CATEGORIES } from "@/utils/constants";
import { ogImageUrl } from "@/utils/ogImageUrl";
import { AspectRatio } from "@radix-ui/react-aspect-ratio";
import Image from "next/image";
import Link from "next/link";
import { LuArrowRightCircle } from "react-icons/lu";

export async function generateMetadata() {
  const pageTitle = "Print Products in Toronto";
  const title = `${pageTitle} | Gemprint`;
  const description =
    "Browse print products made in Toronto & the GTA — business cards, flyers, postcards, brochures, signs and more, with fast turnaround.";

  const img = `${process.env.NEXT_PUBLIC_BASE_URL}/images/brochures/brochures_1.jpg`;

  return {
    title: pageTitle,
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

export default async function PrintProducts({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  const storefrontEnabled = isStorefrontEnabled();
  const q = storefrontEnabled ? (await searchParams).q : undefined;
  const query = (q ?? "").trim().toLowerCase();
  const categories = storefrontEnabled
    ? (await getStorefrontCatalog()).map((category) => ({
        slug: category.slug,
        name: category.name,
        description: category.description ?? "",
        image: category.image ?? "/placeholder.svg",
        alt: category.name,
      }))
    : CATEGORIES.map((item) => ({
        slug: item.category,
        name: item.name,
        description: item.description,
        image: item.images[0].href || "/placeholder.svg",
        alt: item.images[0].alt,
      }));
  const filteredCategories = query
    ? categories.filter(
        (item) =>
          item.name.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query)
      )
    : categories;

  return (
    <Container>
      <Section>
        <SectionHeader>
          {storefrontEnabled && (
            <p className="mb-2 font-mono text-sm text-muted-foreground">
              Our catalog
            </p>
          )}
          <Heading as="h1">Print Products in Toronto</Heading>

          <Heading as="p">
            Quality print solutions in Toronto and the GTA. From business cards
            to banners, we deliver exceptional materials that make your brand
            stand out.
          </Heading>
        </SectionHeader>
        {query && (
          <p className="mb-6 text-sm text-muted-foreground">
            Showing results for &ldquo;{q}&rdquo; —{" "}
            <Link
              href="/print-products"
              className="underline decoration-primary decoration-2 underline-offset-4"
            >
              clear search
            </Link>
          </p>
        )}
        {filteredCategories.length === 0 ? (
          <p className="py-12 text-center text-muted-foreground">
            No products match &ldquo;{q}&rdquo;.{" "}
            <Link
              href="/print-products"
              className="underline decoration-primary decoration-2 underline-offset-4"
            >
              Browse all products
            </Link>
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
            {filteredCategories.map((item) => (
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
                  <p className="mb-4 text-muted-foreground">
                    {item.description}
                  </p>
                  <div className="flex items-center text-sm font-medium text-foreground">
                    Explore products
                    <LuArrowRightCircle className="ml-1 h-4 w-4 text-primary transition-transform group-hover:translate-x-1" />
                  </div>
                </div>
              </Link>
            ))}
          </div>
        )}
      </Section>
    </Container>
  );
}
