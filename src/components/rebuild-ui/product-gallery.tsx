"use client";

import { responsiveImage } from "@/lib/responsive-image";
import { cn } from "@/utils/cn";
import { useState } from "react";

type ProductGalleryProps = {
  /** Ordered gallery images (the first is the initial main image). */
  images: string[];
  alt: string;
  className?: string;
};

/**
 * Rebuild-kit product gallery: a square main image framed by printer's crop
 * marks with a thumbnail rail (vertical on `md+`, horizontal below). The main
 * image is swap-on-click; a single image renders no rail.
 */
export function ProductGallery({
  images,
  alt,
  className,
}: ProductGalleryProps) {
  const [active, setActive] = useState(0);
  const safeImages =
    images.length > 0 ? images : ["/images/products/business-cards.webp"];
  const current = safeImages[Math.min(active, safeImages.length - 1)];
  const multiple = safeImages.length > 1;

  return (
    <div
      className={cn(
        "flex flex-col gap-3 md:flex-row-reverse md:items-start",
        className
      )}
    >
      <div className="relative aspect-square flex-1 overflow-hidden rounded-2xl bg-muted ring-1 ring-border">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={current}
          src={current}
          srcSet={responsiveImage(current).srcSet}
          sizes="(min-width: 1024px) 50vw, (min-width: 640px) 100vw, min(100vw, 260px)"
          alt={alt}
          width={1024}
          height={1024}
          fetchPriority="high"
          className="absolute inset-0 h-full w-full object-cover"
        />
        <span
          aria-hidden="true"
          className="absolute left-4 top-4 size-4 border-l-2 border-t-2 border-background/90"
        />
        <span
          aria-hidden="true"
          className="absolute right-4 top-4 size-4 border-r-2 border-t-2 border-background/90"
        />
        <span
          aria-hidden="true"
          className="absolute bottom-4 left-4 size-4 border-b-2 border-l-2 border-background/90"
        />
        <span
          aria-hidden="true"
          className="absolute bottom-4 right-4 size-4 border-b-2 border-r-2 border-background/90"
        />
      </div>

      {multiple && (
        <ul className="flex gap-3 md:w-20 md:flex-col">
          {safeImages.map((image, index) => {
            const selected = index === active;
            return (
              <li key={image} className="w-20 shrink-0">
                <button
                  type="button"
                  aria-label={`View image ${index + 1}`}
                  aria-pressed={selected}
                  onClick={() => setActive(index)}
                  className={cn(
                    "relative block aspect-square w-full overflow-hidden rounded-lg bg-muted",
                    selected
                      ? "ring-2 ring-foreground"
                      : "opacity-70 ring-1 ring-border hover:opacity-100"
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    key={image}
                    src={image}
                    srcSet={responsiveImage(image).srcSet}
                    sizes="80px"
                    alt=""
                    width={1024}
                    height={1024}
                    loading="lazy"
                    decoding="async"
                    className="absolute inset-0 h-full w-full object-cover"
                  />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
