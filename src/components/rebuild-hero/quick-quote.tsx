"use client";

import { widgetDefaultOptionIds } from "@/lib/catalog";
import type { CatalogProduct, QuickQuoteCategory } from "@/lib/catalog";
import { priceBreakSteps } from "@/lib/storefront";
import { cn } from "@/utils/cn";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { LuArrowRight, LuBadgeCheck, LuZap } from "react-icons/lu";

type PriceState =
  | { status: "loading" }
  | { status: "ready"; price: number | null };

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

function findTurnaroundGroup(optionGroups: CatalogProduct["optionGroups"]) {
  const groups = nonQuantityGroups(optionGroups);
  return (
    groups.find((group) => /turnaround|rush/i.test(group.group)) ??
    groups.find((group) => /turnaround/i.test(group.label ?? "")) ??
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
      setPriceState({ status: "ready", price: null });
      return;
    }
    setPriceState({ status: "loading" });
    let cancelled = false;
    const timer = setTimeout(async () => {
      let price: number | null = null;
      try {
        price = await fetchQuote(product, optionIds, quantity);
      } catch {
        price = null;
      }
      if (!cancelled) setPriceState({ status: "ready", price });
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
  categories,
  activeSlug,
  onChange,
}: {
  categories: QuickQuoteCategory[];
  activeSlug: string;
  onChange: (slug: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 gap-2 border-b px-4 py-3 sm:grid-cols-4 md:px-5">
      {categories.map((entry) => {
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
}: {
  quantity: number | null;
  productName: string;
  priceState: PriceState;
  orderHref: string;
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
  categories,
}: { categories: QuickQuoteCategory[] }) {
  const [slug, setSlug] = useState(categories[0]?.slug ?? "");
  const [productIndex, setProductIndex] = useState(0);
  const [options, setOptions] = useState<Record<string, number>>({});
  const [quantity, setQuantity] = useState<number | null>(null);

  const category =
    categories.find((entry) => entry.slug === slug) ?? categories[0];
  const products = category?.products ?? [];
  const product = products[productIndex] ?? products[0];

  const sizeGroup = useMemo(
    () => (product ? findSizeGroup(product.optionGroups) : null),
    [product]
  );
  const turnaroundGroup = useMemo(
    () => (product ? findTurnaroundGroup(product.optionGroups) : null),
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

  if (!product) return null;

  const productHref = `/print-products/${category.slug}/${product.slug}`;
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
        categories={categories}
        activeSlug={category.slug}
        onChange={(next) => {
          setSlug(next);
          setProductIndex(0);
        }}
      />

      <div className="grid md:grid-cols-[1fr_1.15fr]">
        <QuoteImage product={product} sizeLabel={sizeLabel} />

        <div className="flex flex-col gap-4 p-4 md:border-l md:p-5">
          {sizeGroup?.values && sizeGroup.values.length > 0 && (
            <OptionSelect
              label="Size"
              id="quote-size"
              options={sizeGroup.values.map((option) => ({
                value: option.value,
                optionId: option.optionId,
              }))}
              value={String(options[sizeGroup.group] ?? "")}
              onChange={(optionId) =>
                setOptions((current) => ({
                  ...current,
                  [sizeGroup.group]: optionId,
                }))
              }
            />
          )}

          <div className="flex flex-col gap-1.5">
            <label htmlFor="quote-stock" className="text-sm font-medium">
              Paper &amp; finish
            </label>
            <select
              id="quote-stock"
              value={productIndex}
              onChange={(event) => setProductIndex(Number(event.target.value))}
              className="h-10 w-full appearance-none rounded-lg border bg-background px-3 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              {products.map((entry, index) => (
                <option key={entry.id} value={index}>
                  {entry.name}
                </option>
              ))}
            </select>
          </div>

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

          {turnaroundGroup?.values && turnaroundGroup.values.length > 0 && (
            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-medium">Turnaround</legend>
              <div className="grid grid-cols-2 gap-2">
                {turnaroundGroup.values.map((option) => {
                  const active =
                    options[turnaroundGroup.group] === option.optionId;
                  const isRush = /rush|next/i.test(option.value);
                  return (
                    <button
                      key={option.optionId}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        setOptions((current) => ({
                          ...current,
                          [turnaroundGroup.group]: option.optionId,
                        }))
                      }
                      className={cn(
                        "flex h-auto flex-col items-start gap-0 rounded-lg border px-3 py-2 text-left",
                        active
                          ? "border-foreground bg-foreground text-background"
                          : "hover:bg-muted"
                      )}
                    >
                      <span className="flex items-center gap-1 text-sm font-medium">
                        {isRush && (
                          <LuZap className="size-3.5" aria-hidden="true" />
                        )}
                        {option.value}
                      </span>
                    </button>
                  );
                })}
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
      />
    </section>
  );
}
