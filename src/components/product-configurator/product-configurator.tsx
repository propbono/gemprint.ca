"use client";

import { type StorefrontVariant, priceBreakSteps } from "@/lib/storefront";
import { useEffect, useMemo, useState } from "react";

type ProductConfiguratorProps = {
  productId: number;
  variants: StorefrontVariant[];
};

type PriceState =
  | { status: "loading"; price: null; onRequest: false }
  | { status: "ready"; price: number | null; onRequest: boolean };

const QUANTITY_GROUP = "qty";

function optionGroupsOf(variant: StorefrontVariant) {
  return (variant.optionGroups ?? []).filter(
    (group) => group.group !== QUANTITY_GROUP
  );
}

function defaultSelections(variant: StorefrontVariant) {
  const selected: Record<string, number> = {};
  for (const group of optionGroupsOf(variant)) {
    const first = group.values?.[0];
    if (first) selected[group.group] = first.optionId;
  }
  const steps = priceBreakSteps(variant);
  return { selected, quantity: steps[0] ?? null };
}

function cheapestVariantIndex(variants: StorefrontVariant[]): number {
  let bestIndex = 0;
  let bestPrice: number | null | undefined = variants[0]?.basePrice;
  for (let i = 1; i < variants.length; i++) {
    const price = variants[i]?.basePrice;
    if (price != null && (bestPrice == null || price < bestPrice)) {
      bestIndex = i;
      bestPrice = price;
    }
  }
  return bestIndex;
}

function currentOptionIds(
  variant: StorefrontVariant,
  selected: Record<string, number>
): number[] {
  const ids: number[] = [];
  for (const group of optionGroupsOf(variant)) {
    const id = selected[group.group];
    if (id != null) ids.push(id);
  }
  return ids;
}

function PriceOnRequest() {
  return (
    <span>
      Price on request —{" "}
      <a className="underline" href="/contact-us">
        contact us
      </a>{" "}
      for a quote.
    </span>
  );
}

export function ProductConfigurator({
  productId,
  variants,
}: ProductConfiguratorProps) {
  const initialVariantIndex =
    variants.length > 0 ? cheapestVariantIndex(variants) : 0;
  const [variantIndex, setVariantIndex] = useState(initialVariantIndex);
  const [selected, setSelected] = useState<Record<string, number>>(() =>
    variants[initialVariantIndex]
      ? defaultSelections(variants[initialVariantIndex]).selected
      : {}
  );
  const [quantity, setQuantity] = useState<number | null>(() =>
    variants[initialVariantIndex]
      ? defaultSelections(variants[initialVariantIndex]).quantity
      : null
  );
  const [priceState, setPriceState] = useState<PriceState>({
    status: "loading",
    price: null,
    onRequest: false,
  });

  const variant =
    variants[Math.min(variantIndex, Math.max(variants.length - 1, 0))];
  const optionIds = useMemo(
    () => (variant ? currentOptionIds(variant, selected) : []),
    [variant, selected]
  );
  const steps = variant ? priceBreakSteps(variant) : [];

  useEffect(() => {
    if (!variant || quantity == null) {
      setPriceState({ status: "ready", price: null, onRequest: true });
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setPriceState({ status: "loading", price: null, onRequest: false });
      try {
        const response = await fetch("/api/storefront/price", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            productId,
            variantId: variant.sinaLiteProductId,
            optionIds,
            quantity,
          }),
        });
        const data = (await response.json()) as {
          price?: number | null;
          onRequest?: boolean;
        };
        if (cancelled) return;
        if (response.ok) {
          setPriceState({
            status: "ready",
            price: data.price ?? null,
            onRequest: data.onRequest === true || data.price == null,
          });
        } else {
          setPriceState({ status: "ready", price: null, onRequest: true });
        }
      } catch {
        if (!cancelled) {
          setPriceState({ status: "ready", price: null, onRequest: true });
        }
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [productId, variant, optionIds, quantity]);

  if (!variant) {
    return <PriceOnRequest />;
  }

  function selectVariant(index: number) {
    setVariantIndex(index);
    const next = variants[index];
    const defaults = defaultSelections(next);
    setSelected(defaults.selected);
    setQuantity(defaults.quantity);
  }

  return (
    <div className="grid gap-8">
      {variants.length > 1 && (
        <fieldset>
          <legend className="mb-2 text-sm font-semibold">Finish</legend>
          <div className="flex flex-wrap gap-2">
            {variants.map((item, index) => (
              <button
                key={item.sinaLiteProductId}
                type="button"
                onClick={() => selectVariant(index)}
                className={
                  index === variantIndex
                    ? "rounded-md border border-primary bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
                    : "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
                }
              >
                {item.name}
              </button>
            ))}
          </div>
        </fieldset>
      )}

      {optionGroupsOf(variant).map((group) => (
        <fieldset key={group.group}>
          <legend className="mb-2 text-sm font-semibold">
            {group.label ?? group.group}
          </legend>
          <div className="flex flex-wrap gap-2">
            {(group.values ?? []).map((option) => (
              <button
                key={option.optionId}
                type="button"
                onClick={() =>
                  setSelected((current) => ({
                    ...current,
                    [group.group]: option.optionId,
                  }))
                }
                className={
                  selected[group.group] === option.optionId
                    ? "rounded-md border border-primary bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
                    : "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
                }
              >
                {option.value}
              </button>
            ))}
          </div>
        </fieldset>
      ))}

      <fieldset>
        <legend className="mb-2 text-sm font-semibold">Quantity</legend>
        <div className="flex flex-wrap gap-2">
          {steps.map((step) => (
            <button
              key={step}
              type="button"
              onClick={() => setQuantity(step)}
              className={
                quantity === step
                  ? "rounded-md border border-primary bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
                  : "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              }
            >
              {step}
            </button>
          ))}
        </div>
      </fieldset>

      <div
        aria-live="polite"
        className="rounded-md border bg-muted/50 p-4 text-lg font-semibold"
      >
        {priceState.status === "loading" ? (
          "Updating price…"
        ) : priceState.onRequest || priceState.price == null ? (
          <PriceOnRequest />
        ) : (
          <span data-testid="configurator-price">
            ${priceState.price.toFixed(2)} CAD
          </span>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        Price excludes shipping and tax. Production time begins after artwork
        approval.
      </p>
    </div>
  );
}
