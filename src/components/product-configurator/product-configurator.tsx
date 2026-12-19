"use client";

import { useCart } from "@/components/cart/cart-provider";
import { newLineId } from "@/lib/cart";
import { type StorefrontOptionGroup, priceBreakSteps } from "@/lib/storefront";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

type ProductConfiguratorProps = {
  productId: number;
  productName: string;
  productHref: string;
  categorySlug?: string | null;
  sinaLiteProductId: string;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  optionGroups: StorefrontOptionGroup[];
  initialSelected?: Record<string, number> | null;
  initialQuantity?: number | null;
};

type PriceState =
  | {
      status: "loading";
      price: null;
      currency: null;
      quotedAt: null;
      onRequest: false;
    }
  | {
      status: "ready";
      price: number | null;
      currency: string | null;
      quotedAt: string | null;
      onRequest: boolean;
    };

const QUANTITY_GROUP = "qty";

function optionGroupsOf(optionGroups: StorefrontOptionGroup[]) {
  return optionGroups.filter((group) => group.group !== QUANTITY_GROUP);
}

function defaultSelections(optionGroups: StorefrontOptionGroup[]) {
  const selected: Record<string, number> = {};
  for (const group of optionGroupsOf(optionGroups)) {
    const first = group.values?.[0];
    if (first) selected[group.group] = first.optionId;
  }
  const steps = priceBreakSteps({ optionGroups });
  return { selected, quantity: steps[0] ?? null };
}

function seededSelections(
  optionGroups: StorefrontOptionGroup[],
  initial: Record<string, number> | null | undefined
): Record<string, number> {
  const selected = defaultSelections(optionGroups).selected;
  if (!initial) return selected;
  for (const group of optionGroupsOf(optionGroups)) {
    const id = initial[group.group];
    if (
      id != null &&
      (group.values ?? []).some((value) => value.optionId === id)
    ) {
      selected[group.group] = id;
    }
  }
  return selected;
}

function seededQuantity(
  optionGroups: StorefrontOptionGroup[],
  initial: number | null | undefined,
  minQuantity?: number | null,
  maxQuantity?: number | null
): number | null {
  const steps = priceBreakSteps({ optionGroups, minQuantity, maxQuantity });
  if (initial != null && steps.includes(initial)) return initial;
  return steps[0] ?? null;
}

function currentOptionIds(
  optionGroups: StorefrontOptionGroup[],
  selected: Record<string, number>
): number[] {
  const ids: number[] = [];
  for (const group of optionGroupsOf(optionGroups)) {
    const id = selected[group.group];
    if (id != null) ids.push(id);
  }
  return ids;
}

function currentOptionLabels(
  optionGroups: StorefrontOptionGroup[],
  selected: Record<string, number>
): string[] {
  const labels: string[] = [];
  for (const group of optionGroupsOf(optionGroups)) {
    const id = selected[group.group];
    if (id == null) continue;
    const option = group.values?.find((value) => value.optionId === id);
    if (option) labels.push(option.value);
  }
  return labels;
}

async function requestPrice(
  productId: number,
  sinaLiteProductId: string,
  optionIds: number[],
  quantity: number
): Promise<{
  price: number | null;
  currency: string;
  quotedAt: string | null;
  onRequest: boolean;
} | null> {
  try {
    const response = await fetch("/api/storefront/price", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        productId,
        variantId: sinaLiteProductId,
        optionIds,
        quantity,
      }),
    });
    const data = (await response.json()) as {
      price?: number | null;
      onRequest?: boolean;
      currency?: string | null;
      quotedAt?: string | null;
    };
    if (!response.ok) return null;
    return {
      price: data.price ?? null,
      currency: data.currency ?? "CAD",
      quotedAt: data.quotedAt ?? null,
      onRequest: data.onRequest === true || data.price == null,
    };
  } catch {
    return null;
  }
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
  productName,
  productHref,
  categorySlug = null,
  sinaLiteProductId,
  minQuantity,
  maxQuantity,
  optionGroups,
  initialSelected,
  initialQuantity,
}: ProductConfiguratorProps) {
  const { dispatch } = useCart();
  const [selected, setSelected] = useState<Record<string, number>>(() =>
    seededSelections(optionGroups, initialSelected)
  );
  const [quantity, setQuantity] = useState<number | null>(() =>
    seededQuantity(optionGroups, initialQuantity, minQuantity, maxQuantity)
  );
  const [priceState, setPriceState] = useState<PriceState>({
    status: "loading",
    price: null,
    currency: null,
    quotedAt: null,
    onRequest: false,
  });
  const [added, setAdded] = useState(false);

  const optionIds = useMemo(
    () => currentOptionIds(optionGroups, selected),
    [optionGroups, selected]
  );
  const config = { optionGroups, minQuantity, maxQuantity };
  const steps = priceBreakSteps(config);

  useEffect(() => {
    setAdded(false);
    if (quantity == null) {
      setPriceState({
        status: "ready",
        price: null,
        currency: null,
        quotedAt: null,
        onRequest: true,
      });
      return;
    }
    setPriceState({
      status: "loading",
      price: null,
      currency: null,
      quotedAt: null,
      onRequest: false,
    });
    let cancelled = false;
    const timer = setTimeout(async () => {
      const result = await requestPrice(
        productId,
        sinaLiteProductId,
        optionIds,
        quantity
      );
      if (cancelled) return;
      if (result) {
        setPriceState({ status: "ready", ...result });
      } else {
        setPriceState({
          status: "ready",
          price: null,
          currency: null,
          quotedAt: null,
          onRequest: true,
        });
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [productId, sinaLiteProductId, optionIds, quantity]);

  function addToCart() {
    if (
      quantity == null ||
      priceState.status !== "ready" ||
      priceState.price == null
    ) {
      return;
    }
    dispatch({
      type: "add",
      line: {
        id: newLineId(),
        productId,
        productName,
        productHref,
        variantId: sinaLiteProductId,
        variantName: "",
        optionIds,
        optionLabels: currentOptionLabels(optionGroups, selected),
        categorySlug,
        quantity,
        price: priceState.price,
        currency: priceState.currency ?? "CAD",
        quotedAt: priceState.quotedAt ?? new Date().toISOString(),
        quotedQuantity: quantity,
        quantitySteps: steps,
      },
    });
    setAdded(true);
  }

  return (
    <div className="grid gap-8">
      {optionGroupsOf(optionGroups).map((group) => (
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
                    ? "rounded-md border border-primary bg-primary px-3 py-2 text-sm font-medium text-foreground"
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
                  ? "rounded-md border border-primary bg-primary px-3 py-2 text-sm font-medium text-foreground"
                  : "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              }
            >
              {step}
            </button>
          ))}
        </div>
      </fieldset>

      <div className="flex flex-wrap items-stretch gap-3">
        <div
          aria-live="polite"
          className="flex-1 rounded-md border bg-muted/50 p-4 text-lg font-semibold"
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
        <button
          type="button"
          data-testid="add-to-cart"
          disabled={priceState.status !== "ready" || priceState.price == null}
          onClick={addToCart}
          className="rounded-md bg-primary px-5 py-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
        >
          Add to cart
        </button>
      </div>
      {added && (
        <p className="text-sm font-medium text-primary">
          Added to cart —{" "}
          <Link className="underline" href="/cart">
            view cart
          </Link>
        </p>
      )}

      <p className="text-sm text-muted-foreground">
        Price excludes shipping and tax. Production time begins after artwork
        approval.
      </p>
    </div>
  );
}
