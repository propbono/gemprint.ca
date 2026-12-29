"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { LuChevronDown, LuLayoutGrid } from "react-icons/lu";
import { CategoryDropdown } from "./category-dropdown";
import { MegaMenu } from "./mega-menu";
import type { RebuildHeaderCategory } from "./types";

const COMPANY_LINKS = [
  { href: "/about", title: "About" },
  { href: "/faq", title: "FAQs" },
  { href: "/contact-us", title: "Contact" },
];

/** Small delay so a mouse move from the mega menu trigger into its panel doesn't flicker. */
const CLOSE_DELAY_MS = 120;

function panelIdFor(slug: string): string {
  return `header-category-panel-${slug}`;
}

/**
 * The `lg+` category row ("All products" ink trigger + featured categories +
 * About/FAQs/Contact). "All products" opens the mega menu; each featured
 * category is a link + chevron trigger whose quick product dropdown opens on
 * hover or focus-within (kit v2 CSS). Only one panel is open at a time and
 * clicking any link still navigates.
 */
export function CategoryNav({
  categories,
}: {
  categories: RebuildHeaderCategory[];
}) {
  const [megaOpen, setMegaOpen] = useState(false);
  const [openCategory, setOpenCategory] = useState<string | null>(null);
  const [dismissedCategory, setDismissedCategory] = useState<string | null>(
    null
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerRefs = useRef(new Map<string, HTMLAnchorElement>());
  const pendingFocusRef = useRef<string | null>(null);
  const featured = categories.filter((category) => category.featured);

  const cancelClose = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setMegaOpen(false);
      setOpenCategory(null);
    }, CLOSE_DELAY_MS);
  }, [cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  const openPanel = useCallback(
    (slug: string) => {
      cancelClose();
      setMegaOpen(false);
      setDismissedCategory(null);
      setOpenCategory(slug);
    },
    [cancelClose]
  );

  const closePanel = useCallback((slug: string) => {
    setOpenCategory((current) => (current === slug ? null : current));
    setDismissedCategory(slug);
  }, []);

  useEffect(() => {
    if (!(megaOpen || openCategory)) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setMegaOpen(false);
      if (openCategory) {
        const slug = openCategory;
        triggerRefs.current.get(slug)?.focus();
        setDismissedCategory(slug);
        setOpenCategory(null);
      }
    }
    function onPointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        if (openCategory) setDismissedCategory(openCategory);
        setOpenCategory(null);
        setMegaOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [megaOpen, openCategory]);

  // ArrowDown on a category trigger opens its panel and moves focus into it.
  useEffect(() => {
    const slug = pendingFocusRef.current;
    if (!slug || openCategory !== slug) return;
    pendingFocusRef.current = null;
    document
      .getElementById(panelIdFor(slug))
      ?.querySelector<HTMLElement>("a")
      ?.focus();
  }, [openCategory]);

  if (featured.length === 0) {
    return (
      <div className="hidden border-t lg:block">
        <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-6 px-6">
          <nav className="flex items-center gap-1">
            {COMPANY_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                prefetch={false}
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
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
      onBlur={(event) => {
        if (
          !containerRef.current?.contains(event.relatedTarget as Node | null)
        ) {
          setOpenCategory(null);
          setMegaOpen(false);
        }
      }}
    >
      <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-3 px-6">
        <nav aria-label="Print categories" className="min-w-0 flex-1">
          <ul className="flex items-center gap-0.5">
            <li className="flex items-center">
              <button
                type="button"
                aria-haspopup="true"
                aria-expanded={megaOpen}
                onMouseEnter={() => {
                  cancelClose();
                  setMegaOpen(true);
                  setOpenCategory(null);
                }}
                onClick={() => {
                  cancelClose();
                  setMegaOpen((value) => !value);
                }}
                onFocus={() => {
                  cancelClose();
                  setOpenCategory(null);
                  setMegaOpen(false);
                }}
                className="flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3 text-sm font-medium text-background hover:bg-foreground/90"
              >
                <LuLayoutGrid className="size-4" aria-hidden="true" />
                All products
              </button>
            </li>
            {featured.map((category, index) => {
              const isOpen =
                openCategory === category.slug &&
                dismissedCategory !== category.slug;
              const panelId = panelIdFor(category.slug);
              const isLast = index === featured.length - 1;
              return (
                <li
                  key={category.slug}
                  className="category-nav-group relative"
                  data-dismissed={
                    dismissedCategory === category.slug ? "true" : undefined
                  }
                  onMouseEnter={() => openPanel(category.slug)}
                  onMouseLeave={() =>
                    setOpenCategory((current) =>
                      current === category.slug ? null : current
                    )
                  }
                  onFocus={() => openPanel(category.slug)}
                  onBlur={(event) => {
                    if (
                      !event.currentTarget.contains(
                        event.relatedTarget as Node | null
                      )
                    ) {
                      setOpenCategory((current) =>
                        current === category.slug ? null : current
                      );
                      setDismissedCategory((current) =>
                        current === category.slug ? null : current
                      );
                    }
                  }}
                >
                  <div className="flex items-center rounded-md hover:bg-muted focus-within:bg-muted">
                    <Link
                      ref={(node) => {
                        if (node) {
                          triggerRefs.current.set(category.slug, node);
                        } else {
                          triggerRefs.current.delete(category.slug);
                        }
                      }}
                      href={`/print-products/${category.slug}`}
                      prefetch={false}
                      aria-haspopup="true"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => {
                        cancelClose();
                        setMegaOpen(false);
                        setDismissedCategory(category.slug);
                        setOpenCategory(null);
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowDown") return;
                        event.preventDefault();
                        pendingFocusRef.current = category.slug;
                        openPanel(category.slug);
                      }}
                      className="rounded-l-md px-2.5 py-2 text-sm font-medium text-foreground/85 transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      {category.name}
                    </Link>
                    <button
                      type="button"
                      aria-label={`Show ${category.name} products`}
                      aria-haspopup="true"
                      aria-expanded={isOpen}
                      aria-controls={panelId}
                      onClick={() => {
                        if (isOpen) {
                          closePanel(category.slug);
                        } else {
                          openPanel(category.slug);
                        }
                      }}
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowDown") return;
                        event.preventDefault();
                        pendingFocusRef.current = category.slug;
                        openPanel(category.slug);
                      }}
                      className="category-nav-chevron flex h-9 items-center rounded-r-md px-1.5 text-muted-foreground transition-transform focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <LuChevronDown className="size-3.5" aria-hidden="true" />
                    </button>
                  </div>
                  <CategoryDropdown
                    id={panelId}
                    category={category}
                    isOpen={isOpen}
                    alignEnd={isLast}
                    onNavigate={() => {
                      cancelClose();
                      setMegaOpen(false);
                      setDismissedCategory(category.slug);
                      setOpenCategory(null);
                    }}
                  />
                </li>
              );
            })}
          </ul>
        </nav>
        <nav aria-label="Company" className="flex shrink-0 items-center gap-1">
          {COMPANY_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              prefetch={false}
              onMouseEnter={() => {
                cancelClose();
                setMegaOpen(false);
                setOpenCategory(null);
              }}
              onFocus={() => {
                cancelClose();
                setMegaOpen(false);
                setOpenCategory(null);
              }}
              onClick={() => {
                setMegaOpen(false);
                setOpenCategory(null);
              }}
              className="rounded-md px-2 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
            >
              {link.title}
            </Link>
          ))}
        </nav>
      </div>
      {megaOpen && (
        <MegaMenu
          categories={categories}
          onMouseEnter={() => {
            cancelClose();
            setOpenCategory(null);
            setMegaOpen(true);
          }}
          onNavigate={() => setMegaOpen(false)}
        />
      )}
    </div>
  );
}
