"use client";

import {
  FUNNEL_EVENTS,
  buildPriceQuotedProps,
  buildStartOrderClickedProps,
} from "@/lib/analytics";
import { captureEvent } from "@/lib/capture";
import { widgetDefaultOptionIds } from "@/lib/catalog";
import type { CatalogProduct, QuickQuoteProduct } from "@/lib/catalog";
import { priceBreakSteps } from "@/lib/storefront";
import { cn } from "@/utils/cn";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { LuArrowRight, LuBadgeCheck } from "react-icons/lu";

type PriceState =
  | { status: "loading" }
  | {
      status: "ready";
      price: number | null;
      /** The inputs this quote was fetched for, so a stale quote is never used. */
      productId: number | null;
      quantity: number | null;
      optionKey: string;
    };

const QUANTITY_GROUP = "qty";

function nonQuantityGroups(optionGroups: CatalogProduct["optionGroups"]) {
  return (optionGroups ?? []).filter((group) => group.group !== QUANTITY_GROUP);
}

function findSizeGroup(optionGroups: CatalogProduct["optionGroups"]) {
  const groups = nonQuantityGroups(optionGroups);
  return (
    groups.find((group) => group.group.toLowerCase() === "size") ??
    groups.find((group) =>
      (group.label ?? "").toLowerCase().includes("size")
    ) ??
    null
  );
}

function computeDefaults(product: CatalogProduct) {
  const options: Record<string, number> = {};
  for (const group of nonQuantityGroups(product.optionGroups)) {
    const first = group.values?.[0];
    if (first) options[group.group] = first.optionId;
  }
  return { options, quantity: priceBreakSteps(product)[0] ?? null };
}

function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

function formatPerUnit(price: number, quantity: number): string {
  const unit = price / quantity;
  return `$${unit < 1 ? unit.toFixed(3) : unit.toFixed(2)}`;
}

function buildOrderHref(
  productHref: string,
  options: Record<string, number>,
  quantity: number | null
): string {
  const config = JSON.stringify({ options, quantity });
  return `${productHref}?config=${encodeURIComponent(config)}`;
}

async function fetchQuote(
  product: CatalogProduct,
  optionIds: number[],
  quantity: number
) {
  const response = await fetch("/api/storefront/price", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      productId: product.id,
      variantId: product.sinaLiteProductId,
      optionIds,
      quantity,
    }),
  });
  if (!response.ok) return null;
  const data = (await response.json()) as { price?: number | null };
  return data.price ?? null;
}

function usePriceQuote(
  product: CatalogProduct | undefined,
  optionIds: number[],
  quantity: number | null
): PriceState {
  const [priceState, setPriceState] = useState<PriceState>({
    status: "loading",
  });

  useEffect(() => {
    if (!product || quantity == null) {
      setPriceState({
        status: "ready",
        price: null,
        productId: null,
        quantity: null,
        optionKey: "",
      });
      return;
    }
    setPriceState({ status: "loading" });
    let cancelled = false;
    const optionKey = optionIds.join(",");
    const timer = setTimeout(async () => {
      let price: number | null = null;
      try {
        price = await fetchQuote(product, optionIds, quantity);
      } catch {
        price = null;
      }
      if (!cancelled) {
        setPriceState({
          status: "ready",
          price,
          productId: product.id,
          quantity,
          optionKey,
        });
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [product, optionIds, quantity]);

  return priceState;
}

function OptionSelect({
  label,
  id,
  options,
  value,
  onChange,
}: {
  label: string;
  id: string;
  options: { value: string; optionId: number }[];
  value: string;
  onChange: (optionId: number) => void;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-10 w-full appearance-none rounded-lg border bg-background px-3 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
      >
        {options.map((option) => (
          <option key={option.optionId} value={option.optionId}>
            {option.value}
          </option>
        ))}
      </select>
    </div>
  );
}

function ProductToggles({
  products,
  activeSlug,
  onChange,
}: {
  products: QuickQuoteProduct[];
  activeSlug: string;
  onChange: (slug: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 border-b px-4 py-3 sm:grid-cols-4 md:px-5">
      {products.map((entry) => {
        const active = entry.slug === activeSlug;
        return (
          <button
            key={entry.slug}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(entry.slug)}
            className={cn(
              "flex items-center justify-start gap-2 rounded-lg border px-2 py-1.5 text-left",
              active
                ? "border-foreground bg-foreground text-background"
                : "hover:bg-muted"
            )}
          >
            <span className="relative size-8 shrink-0 overflow-hidden rounded-md bg-muted">
              {entry.image && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={entry.image}
                  alt=""
                  width={1024}
                  height={1024}
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 h-full w-full object-cover"
                />
              )}
            </span>
            <span className="text-sm">{entry.shortName}</span>
          </button>
        );
      })}
    </div>
  );
}

function QuoteImage({
  product,
  sizeLabel,
}: {
  product: CatalogProduct;
  sizeLabel: string;
}) {
  return (
    <div className="relative hidden p-5 md:block">
      <div className="relative aspect-square">
        <span
          aria-hidden="true"
          className="absolute left-0 top-0 size-3 border-l border-t border-foreground/50"
        />
        <span
          aria-hidden="true"
          className="absolute right-0 top-0 size-3 border-r border-t border-foreground/50"
        />
        <span
          aria-hidden="true"
          className="absolute bottom-0 left-0 size-3 border-b border-l border-foreground/50"
        />
        <span
          aria-hidden="true"
          className="absolute bottom-0 right-0 size-3 border-b border-r border-foreground/50"
        />
        <div className="absolute inset-3 overflow-hidden rounded-sm bg-muted">
          {product.image && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={product.slug}
              src={product.image}
              alt={`${product.name} printed by Gemprint`}
              width={1024}
              height={1024}
              fetchPriority="high"
              className="h-full w-full object-cover"
            />
          )}
        </div>
      </div>
      <p className="mt-3 text-center font-mono text-xs text-muted-foreground">
        {sizeLabel}
      </p>
    </div>
  );
}

function PriceFooter({
  quantity,
  productName,
  priceState,
  orderHref,
  onStartOrder,
}: {
  quantity: number | null;
  productName: string;
  priceState: PriceState;
  orderHref: string;
  onStartOrder: () => void;
}) {
  const price = priceState.status === "ready" ? priceState.price : null;
  return (
    <div className="flex flex-col gap-4 border-t bg-muted/60 p-4 sm:flex-row sm:items-end sm:justify-between md:px-5">
      <div aria-live="polite" className="flex flex-col">
        {quantity != null && (
          <span className="text-xs text-muted-foreground">
            {quantity.toLocaleString("en-CA")} {productName}
          </span>
        )}
        <span className="text-3xl font-bold tracking-tight tabular-nums">
          {priceState.status === "loading"
            ? "Updating…"
            : price != null
              ? formatMoney(price)
              : "Price on request"}
        </span>
        {price != null && quantity != null && (
          <span className="font-mono text-xs text-muted-foreground">
            {formatPerUnit(price, quantity)} each
          </span>
        )}
      </div>
      <div className="flex flex-col gap-2 sm:items-end">
        <Link
          href={orderHref}
          onClick={onStartOrder}
          className="flex h-12 items-center justify-center gap-2 rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
        >
          Start this order
          <LuArrowRight className="size-4" aria-hidden="true" />
        </Link>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <LuBadgeCheck className="size-3.5 text-primary" aria-hidden="true" />
          Free file check before we print
        </p>
      </div>
    </div>
  );
}

export function QuickQuote({
  products,
}: {
  products: QuickQuoteProduct[];
}) {
  const first = products[0];
  const [slug, setSlug] = useState(first?.slug ?? "");
  const [options, setOptions] = useState<Record<string, number>>(() =>
    first ? computeDefaults(first.product).options : {}
  );
  const [quantity, setQuantity] = useState<number | null>(() =>
    first ? computeDefaults(first.product).quantity : null
  );

  const selected = products.find((entry) => entry.slug === slug) ?? first;
  const product = selected?.product;

  const optionGroups = useMemo(
    () => (product ? nonQuantityGroups(product.optionGroups) : []),
    [product]
  );
  const sizeGroup = useMemo(
    () => (product ? findSizeGroup(product.optionGroups) : null),
    [product]
  );
  const quantitySteps = useMemo(
    () => (product ? priceBreakSteps(product) : []),
    [product]
  );
  const optionIds = useMemo(
    () =>
      product ? widgetDefaultOptionIds(product.optionGroups, options) : [],
    [product, options]
  );

  useEffect(() => {
    if (!product) return;
    const defaults = computeDefaults(product);
    setOptions(defaults.options);
    setQuantity(defaults.quantity);
  }, [product]);

  const priceState = usePriceQuote(product, optionIds, quantity);

  // One `price_quoted` event per settled quote: the price hook already debounces
  // fetches, and the signature guard makes sure re-renders (or an identical
  // re-quote) never double-count a quote. A ready quote is only trusted when it
  // was fetched for the current product, quantity and option selection (a
  // product/quantity switch renders once with the previous quote still in
  // state before the fetch effect flips to loading).
  const optionKey = optionIds.join(",");
  const quoteIsCurrent =
    priceState.status === "ready" &&
    product != null &&
    priceState.productId === product.id &&
    priceState.quantity === quantity &&
    priceState.optionKey === optionKey;
  const quotedPrice = quoteIsCurrent ? priceState.price : null;
  const quoteSignature =
    product && quantity != null && quotedPrice != null
      ? `${product.id}|${quantity}|${optionKey}|${quotedPrice}`
      : null;
  const lastQuotedRef = useRef<string | null>(null);
  const categorySlug = selected?.categorySlug ?? null;

  useEffect(() => {
    if (quoteSignature == null || !product || quantity == null) return;
    if (quotedPrice == null) return;
    if (lastQuotedRef.current === quoteSignature) return;
    lastQuotedRef.current = quoteSignature;
    captureEvent(
      FUNNEL_EVENTS.priceQuoted,
      buildPriceQuotedProps({
        productId: product.id,
        productSlug: product.slug,
        productName: product.name,
        category: categorySlug,
        quantity,
        optionCount: optionIds.length,
        price: quotedPrice,
      })
    );
  }, [
    quoteSignature,
    product,
    quantity,
    quotedPrice,
    optionIds.length,
    categorySlug,
  ]);
  if (!(product && selected)) return null;

  function startOrder() {
    if (!product) return;
    captureEvent(
      FUNNEL_EVENTS.startOrderClicked,
      buildStartOrderClickedProps({
        productId: product.id,
        productSlug: product.slug,
        productName: product.name,
        category: categorySlug,
        quantity,
        price: quotedPrice,
      })
    );
  }

  const productHref = `/print-products/${selected.categorySlug}/${selected.product.slug}`;
  const orderHref = buildOrderHref(productHref, options, quantity);
  const sizeLabel =
    sizeGroup?.values?.find(
      (option) => option.optionId === options[sizeGroup.group]
    )?.value ?? product.name;

  return (
    <section
      aria-labelledby="quick-quote-title"
      className="overflow-hidden rounded-2xl bg-card text-card-foreground ring-1 ring-border"
    >
      <div className="flex items-center justify-between gap-3 border-b px-4 py-3 md:px-5">
        <h2 id="quick-quote-title" className="font-medium">
          Instant price
        </h2>
        <p className="font-mono text-xs text-muted-foreground">
          CAD · tax extra
        </p>
      </div>

      <ProductToggles
        products={products}
        activeSlug={selected.slug}
        onChange={setSlug}
      />

      <div className="grid md:grid-cols-[1fr_1.15fr]">
        <QuoteImage product={product} sizeLabel={sizeLabel} />

        <div className="flex flex-col gap-4 p-4 md:border-l md:p-5">
          {optionGroups.map((group, index) => (
            <OptionSelect
              key={group.group}
              label={group.label ?? group.group}
              id={`quote-option-${index}`}
              options={(group.values ?? []).map((option) => ({
                value: option.value,
                optionId: option.optionId,
              }))}
              value={String(options[group.group] ?? "")}
              onChange={(optionId) =>
                setOptions((current) => ({
                  ...current,
                  [group.group]: optionId,
                }))
              }
            />
          ))}

          {quantitySteps.length > 0 && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Quantity</legend>
              <div className="grid grid-cols-4 gap-2">
                {quantitySteps.map((step) => (
                  <button
                    key={step}
                    type="button"
                    aria-pressed={quantity === step}
                    onClick={() => setQuantity(step)}
                    className={cn(
                      "h-10 rounded-lg border font-mono",
                      quantity === step
                        ? "border-foreground bg-foreground text-background"
                        : "hover:bg-muted"
                    )}
                  >
                    {step.toLocaleString("en-CA")}
                  </button>
                ))}
              </div>
            </fieldset>
          )}
        </div>
      </div>

      <PriceFooter
        quantity={quantity}
        productName={product.name}
        priceState={priceState}
        orderHref={orderHref}
        onStartOrder={startOrder}
      />
    </section>
  );
}
