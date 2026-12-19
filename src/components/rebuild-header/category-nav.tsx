"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { LuLayoutGrid } from "react-icons/lu";
import { MegaMenu } from "./mega-menu";
import type { RebuildHeaderCategory } from "./types";

const COMPANY_LINKS = [
  { href: "/about", title: "About" },
  { href: "/faq", title: "FAQs" },
  { href: "/contact-us", title: "Contact" },
];

/**
 * The `lg+` category row ("All products" ink trigger + featured categories +
 * About/FAQs/Contact) and its mega menu. Opens on hover and toggles on click
 * for keyboard users; closes on mouse leave.
 */
export function CategoryNav({
  categories,
}: {
  categories: RebuildHeaderCategory[];
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const featured = categories.filter((category) => category.featured);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    function onPointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  if (featured.length === 0) {
    return (
      <div className="hidden border-t lg:block">
        <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-6 px-6">
          <nav className="flex items-center gap-1">
            {COMPANY_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
              >
                {link.title}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative hidden border-t lg:block"
      onMouseLeave={() => setOpen(false)}
    >
      <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-6 px-6">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={open}
            onMouseEnter={() => setOpen(true)}
            onClick={() => setOpen((value) => !value)}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3 text-sm font-medium text-background hover:bg-foreground/90"
          >
            <LuLayoutGrid className="size-4" aria-hidden="true" />
            All products
          </button>
          {featured.map((category) => (
            <Link
              key={category.slug}
              href={`/print-products/${category.slug}`}
              onMouseEnter={() => setOpen(false)}
              onClick={() => setOpen(false)}
              className="inline-flex h-9 items-center px-3 text-sm font-medium text-foreground/80 hover:text-foreground"
            >
              {category.name}
            </Link>
          ))}
        </div>
        <nav className="flex items-center gap-1">
          {COMPANY_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onMouseEnter={() => setOpen(false)}
              onClick={() => setOpen(false)}
              className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
            >
              {link.title}
            </Link>
          ))}
        </nav>
      </div>
      {open && (
        <MegaMenu
          categories={categories}
          onMouseEnter={() => setOpen(true)}
          onNavigate={() => setOpen(false)}
        />
      )}
    </div>
  );
}
