"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { LuLayoutGrid } from "react-icons/lu";
import { CategoryDropdown } from "./category-dropdown";
import { MegaMenu } from "./mega-menu";
import type { RebuildHeaderCategory } from "./types";

const COMPANY_LINKS = [
  { href: "/about", title: "About" },
  { href: "/faq", title: "FAQs" },
  { href: "/contact-us", title: "Contact" },
];

/** Small delay so a mouse move from a category link into its panel doesn't flicker. */
const CLOSE_DELAY_MS = 120;

type OpenMenu = "mega" | string | null;

function panelIdFor(slug: string): string {
  return `header-category-panel-${slug}`;
}

/**
 * The `lg+` category row ("All products" ink trigger + featured categories +
 * About/FAQs/Contact). "All products" opens the mega menu; hovering or
 * focusing a featured category opens its quick product dropdown. Only one
 * panel is open at a time. Clicking any link still navigates.
 */
export function CategoryNav({
  categories,
}: {
  categories: RebuildHeaderCategory[];
}) {
  const [open, setOpen] = useState<OpenMenu>(null);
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
      setOpen(null);
    }, CLOSE_DELAY_MS);
  }, [cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (open !== "mega") {
        triggerRefs.current.get(open as string)?.focus();
      }
      setOpen(null);
    }
    function onPointerDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setOpen(null);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  // ArrowDown on a category link opens its panel and moves focus into it.
  useEffect(() => {
    const slug = pendingFocusRef.current;
    if (!slug || open !== slug) return;
    pendingFocusRef.current = null;
    document
      .getElementById(panelIdFor(slug))
      ?.querySelector<HTMLElement>("a")
      ?.focus();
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
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
      onBlur={(event) => {
        if (
          !containerRef.current?.contains(event.relatedTarget as Node | null)
        ) {
          setOpen(null);
        }
      }}
    >
      <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-6 px-6">
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-haspopup="true"
            aria-expanded={open === "mega"}
            onMouseEnter={() => {
              cancelClose();
              setOpen("mega");
            }}
            onClick={() => {
              cancelClose();
              setOpen((value) => (value === "mega" ? null : "mega"));
            }}
            onFocus={() => {
              cancelClose();
              setOpen((value) => (value === "mega" ? value : null));
            }}
            className="flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-3 text-sm font-medium text-background hover:bg-foreground/90"
          >
            <LuLayoutGrid className="size-4" aria-hidden="true" />
            All products
          </button>
          {featured.map((category) => {
            const isOpen = open === category.slug;
            const panelId = panelIdFor(category.slug);
            return (
              <div key={category.slug} className="relative">
                <Link
                  ref={(node) => {
                    if (node) {
                      triggerRefs.current.set(category.slug, node);
                    } else {
                      triggerRefs.current.delete(category.slug);
                    }
                  }}
                  href={`/print-products/${category.slug}`}
                  aria-haspopup="true"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onMouseEnter={() => {
                    cancelClose();
                    setOpen(category.slug);
                  }}
                  onFocus={() => {
                    cancelClose();
                    setOpen(category.slug);
                  }}
                  onClick={() => {
                    cancelClose();
                    setOpen(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key !== "ArrowDown") return;
                    event.preventDefault();
                    cancelClose();
                    if (open === category.slug) {
                      document
                        .getElementById(panelId)
                        ?.querySelector<HTMLElement>("a")
                        ?.focus();
                    } else {
                      pendingFocusRef.current = category.slug;
                      setOpen(category.slug);
                    }
                  }}
                  className="inline-flex h-9 items-center px-3 text-sm font-medium text-foreground/80 hover:text-foreground"
                >
                  {category.name}
                </Link>
                {isOpen && (
                  <CategoryDropdown
                    id={panelId}
                    category={category}
                    onNavigate={() => setOpen(null)}
                  />
                )}
              </div>
            );
          })}
        </div>
        <nav className="flex items-center gap-1">
          {COMPANY_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              onMouseEnter={() => {
                cancelClose();
                setOpen(null);
              }}
              onFocus={() => {
                cancelClose();
                setOpen(null);
              }}
              onClick={() => setOpen(null)}
              className="rounded-md px-3 py-1.5 text-sm text-muted-foreground hover:text-foreground"
            >
              {link.title}
            </Link>
          ))}
        </nav>
      </div>
      {open === "mega" && (
        <MegaMenu
          categories={categories}
          onMouseEnter={() => {
            cancelClose();
            setOpen("mega");
          }}
          onNavigate={() => setOpen(null)}
        />
      )}
    </div>
  );
}
