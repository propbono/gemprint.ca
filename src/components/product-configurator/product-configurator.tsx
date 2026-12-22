"use client";

import { useCart } from "@/components/cart/cart-provider";
import { StepCircle } from "@/components/rebuild-ui";
import { Spinner } from "@/components/ui/spinner";
import { ToastAction } from "@/components/ui/toast";
import { useToast } from "@/components/ui/use-toast";
import { FUNNEL_EVENTS, buildAddToCartProps } from "@/lib/analytics";
import { captureEvent } from "@/lib/capture";
import { newLineId } from "@/lib/cart";
import { STEP_TITLES, configuratorSteps } from "@/lib/configurator-steps";
import { formatDesignFee, normalizeDesignFee } from "@/lib/design-service";
import { type StorefrontOptionGroup, priceBreakSteps } from "@/lib/storefront";
import { cn } from "@/utils/cn";
import Link from "next/link";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { LuBadgeCheck, LuChevronDown, LuShoppingCart } from "react-icons/lu";

type ProductConfiguratorProps = {
  productId: number;
  productName: string;
  productHref: string;
  /** Product slug for analytics; falls back to the last productHref segment. */
  productSlug?: string | null;
  categorySlug?: string | null;
  sinaLiteProductId: string;
  minQuantity?: number | null;
  maxQuantity?: number | null;
  optionGroups: StorefrontOptionGroup[];
  initialSelected?: Record<string, number> | null;
  initialQuantity?: number | null;
  /** The SKU's finish (e.g. "14pt + AQ"), shown as the "Paper & finish" step. */
  finishLabel?: string | null;
  /** Product thumbnail carried onto the cart line item. */
  productImage?: string | null;
  /** Per-product shipping surcharge (bulky items), added to the flat rate. */
  shippingSurcharge?: number | null;
  /**
   * Flat "Design it for me" fee (CAD) for this product's category, resolved
   * server-side from the category record. Display only — checkout re-computes
   * the fee from the category and never trusts a client amount.
   */
  designFee?: number | null;
};

type ArtworkChoice = "attach" | "upload" | "design";

type TierQuote = {
  price: number | null;
  currency: string;
  quotedAt: string | null;
  onRequest: boolean;
};

type PricesState =
  | { status: "loading"; tiers: Record<number, TierQuote> }
  | { status: "ready"; tiers: Record<number, TierQuote> };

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
  return selected;
}

function seededSelections(
  optionGroups: StorefrontOptionGroup[],
  initial: Record<string, number> | null | undefined
): Record<string, number> {
  const selected = defaultSelections(optionGroups);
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

function currentTurnaroundLabel(
  optionGroups: StorefrontOptionGroup[],
  selected: Record<string, number>
): string | null {
  const group = optionGroups.find(
    (candidate) =>
      candidate.group === "Turnaround" ||
      (candidate.label ?? "").toLowerCase().includes("turnaround")
  );
  if (!group) return null;
  const id = selected[group.group];
  return group.values?.find((value) => value.optionId === id)?.value ?? null;
}

async function requestPrices(
  productId: number,
  sinaLiteProductId: string,
  optionIds: number[],
  quantities: number[]
): Promise<Record<number, TierQuote>> {
  try {
    const response = await fetch("/api/storefront/price", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        productId,
        variantId: sinaLiteProductId,
        optionIds,
        quantities,
      }),
    });
    const data = (await response.json()) as {
      tiers?: Array<{
        quantity?: number;
        price?: number | null;
        onRequest?: boolean;
        currency?: string | null;
        quotedAt?: string | null;
      }>;
    };
    if (!(response.ok && Array.isArray(data.tiers))) return {};
    const tiers: Record<number, TierQuote> = {};
    for (const tier of data.tiers) {
      if (tier.quantity == null) continue;
      tiers[tier.quantity] = {
        price: tier.price ?? null,
        currency: tier.currency ?? "CAD",
        quotedAt: tier.quotedAt ?? null,
        onRequest: tier.onRequest === true || tier.price == null,
      };
    }
    return tiers;
  } catch {
    return {};
  }
}

const ON_REQUEST: TierQuote = {
  price: null,
  currency: "CAD",
  quotedAt: null,
  onRequest: true,
};

function formatMoney(value: number): string {
  return `$${value.toFixed(2)}`;
}

function formatPerUnit(price: number, quantity: number): string {
  const unit = price / quantity;
  return `$${unit < 1 ? unit.toFixed(3) : unit.toFixed(2)}`;
}

function savePercentFor(
  steps: number[],
  step: number,
  tiers: Record<number, TierQuote>
): number {
  const baseStep = steps[0];
  if (baseStep == null || step === baseStep) return 0;
  const basePrice = tiers[baseStep]?.price;
  const stepPrice = tiers[step]?.price;
  if (basePrice == null || stepPrice == null) return 0;
  const basePerUnit = basePrice / baseStep;
  const stepPerUnit = stepPrice / step;
  if (basePerUnit <= 0) return 0;
  const save = Math.round((1 - stepPerUnit / basePerUnit) * 100);
  return save > 0 ? save : 0;
}

function quoteSummary(prices: PricesState, quantity: number | null) {
  const tier = quantity != null ? prices.tiers[quantity] : undefined;
  const price =
    prices.status === "ready" && tier && tier.price != null ? tier.price : null;
  const onRequest =
    prices.status === "ready" && (tier?.onRequest === true || price == null);
  const perUnit =
    price != null && quantity != null ? formatPerUnit(price, quantity) : null;
  const disabled =
    prices.status !== "ready" || quantity == null || price == null;
  return { price, onRequest, perUnit, disabled };
}

function PriceOnRequest() {
  return (
    <span className="text-background">
      Price on request —{" "}
      <a
        className="underline decoration-primary decoration-2 underline-offset-4"
        href="/contact-us"
      >
        contact us
      </a>{" "}
      for a quote.
    </span>
  );
}

function RadioDot({ selected }: { selected: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border-2 border-foreground"
    >
      {selected && <span className="size-2 rounded-full bg-foreground" />}
    </span>
  );
}

/** Kit v2 step shell: numbered size-6 circle, legend mb-3, fieldset gap-3. */
function Step({
  number,
  title,
  children,
}: {
  number: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-3 flex items-center gap-2 font-medium">
        <StepCircle className="size-6">{number}</StepCircle>
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

/** Radio-card grid for one option group (shared by every step). */
function OptionCards({
  group,
  selectedId,
  onSelect,
}: {
  group: StorefrontOptionGroup;
  selectedId: number | undefined;
  onSelect: (optionId: number) => void;
}) {
  const values = group.values ?? [];
  const cols = values.length <= 2 ? 2 : 3;
  return (
    <div
      className={cn(
        "grid gap-2",
        cols === 3 ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-2"
      )}
    >
      {values.map((option) => {
        const active = selectedId === option.optionId;
        return (
          <button
            key={option.optionId}
            type="button"
            aria-pressed={active}
            onClick={() => onSelect(option.optionId)}
            className={cn(
              "flex items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors",
              active
                ? "border-foreground ring-1 ring-foreground"
                : "hover:bg-muted"
            )}
          >
            <RadioDot selected={active} />
            <span className="text-sm font-medium">{option.value}</span>
          </button>
        );
      })}
    </div>
  );
}

/** One SKU-specific finishing group inside the "Paper & finish" step. */
function FinishGroup({
  group,
  selectedId,
  onSelect,
}: {
  group: StorefrontOptionGroup;
  selectedId: number | undefined;
  onSelect: (optionId: number) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <p className="font-mono text-xs uppercase tracking-wide text-muted-foreground">
        {group.label ?? group.group}
      </p>
      <OptionCards group={group} selectedId={selectedId} onSelect={onSelect} />
    </div>
  );
}

function FinishStep({
  number,
  finishLabel,
  groups,
  selected,
  onSelect,
}: {
  number: number;
  finishLabel: string | null;
  groups: StorefrontOptionGroup[];
  selected: Record<string, number>;
  onSelect: (group: string, optionId: number) => void;
}) {
  return (
    <Step number={number} title={STEP_TITLES.finish}>
      <div className="flex flex-col gap-4">
        {finishLabel && (
          <div className="flex items-start gap-3 rounded-lg border border-foreground bg-card p-3 ring-1 ring-foreground">
            <RadioDot selected />
            <span className="flex flex-col">
              <span className="text-sm font-medium">{finishLabel}</span>
              <span className="text-xs text-muted-foreground">
                This product&apos;s stock — included
              </span>
            </span>
          </div>
        )}
        {groups.map((group) => (
          <FinishGroup
            key={group.group}
            group={group}
            selectedId={selected[group.group]}
            onSelect={(optionId) => onSelect(group.group, optionId)}
          />
        ))}
      </div>
    </Step>
  );
}

function QuantityStep({
  number,
  steps,
  quantity,
  tiers,
  onSelect,
}: {
  number: number;
  steps: number[];
  quantity: number | null;
  tiers: Record<number, TierQuote>;
  onSelect: (quantity: number) => void;
}) {
  const selectedTier = quantity != null ? tiers[quantity] : undefined;
  const price = selectedTier?.price ?? null;
  const perUnit =
    price != null && quantity != null ? formatPerUnit(price, quantity) : null;
  const savePercent =
    quantity != null ? savePercentFor(steps, quantity, tiers) : 0;
  return (
    <Step number={number} title={STEP_TITLES.quantity}>
      <div className="flex flex-col gap-3">
        {/* Compact picker: the full price-break list would push Add to cart
            far below the fold on products with 10+ quantities. */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <label htmlFor="configurator-quantity" className="sr-only">
            Quantity
          </label>
          <select
            id="configurator-quantity"
            value={quantity ?? ""}
            onChange={(event) => onSelect(Number(event.target.value))}
            className="h-11 min-w-32 rounded-lg border bg-background px-3 font-mono text-sm font-bold tabular-nums outline-none focus-visible:ring-1 focus-visible:ring-ring"
          >
            {steps.map((step) => (
              <option key={step} value={step}>
                {step.toLocaleString("en-CA")}
              </option>
            ))}
          </select>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {savePercent > 0 && (
              <span className="rounded-md bg-highlight px-2 py-0.5 font-mono text-xs text-highlight-foreground">
                Save {savePercent}%
              </span>
            )}
            <span className="font-mono text-xs text-muted-foreground">
              {perUnit != null ? `${perUnit}/ea` : "—"}
            </span>
            <span className="font-medium tabular-nums">
              {price != null ? formatMoney(price) : "—"}
            </span>
          </div>
        </div>
        {steps.length > 1 && (
          <details className="group">
            <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-mono text-xs text-muted-foreground hover:text-foreground">
              <LuChevronDown
                className="size-3.5 transition-transform group-open:rotate-180"
                aria-hidden="true"
              />
              See all prices ({steps.length})
            </summary>
            <ul className="mt-2 overflow-hidden rounded-lg border">
              {steps.map((step) => {
                const active = quantity === step;
                const tierPrice = tiers[step]?.price ?? null;
                const tierPerUnit =
                  tierPrice != null ? formatPerUnit(tierPrice, step) : null;
                const stepSave = savePercentFor(steps, step, tiers);
                return (
                  <li key={step} className="border-b last:border-b-0">
                    <button
                      type="button"
                      aria-pressed={active}
                      onClick={() => onSelect(step)}
                      className={cn(
                        "flex w-full items-center gap-3 px-3 py-2.5 text-left",
                        active ? "bg-accent" : "bg-card hover:bg-muted"
                      )}
                    >
                      <RadioDot selected={active} />
                      <span className="w-16 font-mono text-sm font-bold tabular-nums">
                        {step.toLocaleString("en-CA")}
                      </span>
                      <span className="flex-1">
                        {stepSave > 0 && (
                          <span className="rounded-md bg-highlight px-2 py-0.5 font-mono text-xs text-highlight-foreground">
                            Save {stepSave}%
                          </span>
                        )}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground">
                        {tierPerUnit != null ? `${tierPerUnit}/ea` : "—"}
                      </span>
                      <span className="w-20 text-right font-medium tabular-nums">
                        {tierPrice != null ? formatMoney(tierPrice) : "—"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </details>
        )}
      </div>
    </Step>
  );
}

const ARTWORK_OPTIONS: Array<{
  id: ArtworkChoice;
  label: string;
  description: string;
}> = [
  {
    id: "attach",
    label: "Attach in the cart",
    description: "Upload your print-ready PDF before checkout",
  },
  {
    id: "upload",
    label: "Upload after checkout",
    description: "We'll email you a secure link",
  },
  {
    id: "design",
    label: "Design it for me",
    description: "Our designers will create it for you",
  },
];

function ArtworkStep({
  number,
  value,
  designFee,
  onChange,
}: {
  number: number;
  value: ArtworkChoice;
  designFee: number;
  onChange: (choice: ArtworkChoice) => void;
}) {
  return (
    <Step number={number} title={STEP_TITLES.artwork}>
      <div className="flex flex-col gap-2">
        {ARTWORK_OPTIONS.map((option) => {
          const active = value === option.id;
          const price =
            option.id === "design" ? formatDesignFee(designFee) : "Free";
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={active}
              data-testid={`artwork-option-${option.id}`}
              onClick={() => onChange(option.id)}
              className={cn(
                "flex items-start gap-3 rounded-lg border p-3 text-left transition-colors",
                active
                  ? "border-foreground bg-card ring-1 ring-foreground"
                  : "hover:bg-muted"
              )}
            >
              <RadioDot selected={active} />
              <span className="flex flex-1 flex-col">
                <span className="font-medium">{option.label}</span>
                <span className="text-sm text-muted-foreground">
                  {option.description}
                </span>
              </span>
              <span
                className={cn(
                  "font-mono text-sm",
                  option.id === "design" && !active && "text-muted-foreground"
                )}
              >
                {price}
              </span>
            </button>
          );
        })}
      </div>
    </Step>
  );
}

function PricePanel({
  summarySpec,
  status,
  price,
  designFee,
  onRequest,
  perUnit,
  disabled,
  adding,
  onAddToCart,
}: {
  summarySpec: string;
  status: PricesState["status"];
  /** Total including the design-service fee when it is selected. */
  price: number | null;
  /** The selected design-service fee (0 when not selected). */
  designFee: number;
  onRequest: boolean;
  perUnit: string | null;
  disabled: boolean;
  adding: boolean;
  onAddToCart: () => void;
}) {
  return (
    <div className="flex flex-col gap-4 rounded-2xl bg-foreground p-5 text-background">
      <div className="flex items-end justify-between gap-4">
        <div className="flex flex-col" aria-live="polite">
          {summarySpec && (
            <span className="text-sm text-background/70">{summarySpec}</span>
          )}
          {status === "loading" ? (
            <span className="text-2xl font-bold tracking-tight">
              Updating price…
            </span>
          ) : onRequest ? (
            <span className="text-xl font-semibold">
              <PriceOnRequest />
            </span>
          ) : price != null ? (
            <span
              data-testid="configurator-price"
              className="text-4xl font-bold tracking-tight tabular-nums"
            >
              {formatMoney(price)}{" "}
              <span className="font-mono text-sm">CAD</span>
            </span>
          ) : null}
        </div>
        {perUnit != null && (
          <span className="pb-1 text-right font-mono text-xs text-background/70">
            {perUnit} each
            <br />
            CAD · tax extra
          </span>
        )}
      </div>
      {designFee > 0 && price != null && (
        <p
          data-testid="design-service-line"
          className="flex items-baseline justify-between gap-4 text-sm"
        >
          <span className="text-background/70">Design service</span>
          <span className="font-mono tabular-nums">
            +{formatDesignFee(designFee)}
          </span>
        </p>
      )}
      <button
        type="button"
        data-testid="add-to-cart"
        disabled={disabled || adding}
        aria-busy={adding || undefined}
        onClick={onAddToCart}
        className="flex h-12 items-center justify-center gap-2 rounded-lg bg-primary text-base font-bold text-primary-foreground hover:bg-primary/90 disabled:pointer-events-none disabled:opacity-50"
      >
        {adding ? (
          <Spinner className="size-5" />
        ) : (
          <LuShoppingCart className="size-5" aria-hidden="true" />
        )}
        {adding ? "Adding…" : "Add to cart"}
      </button>
      <p className="flex items-center justify-center gap-1.5 text-sm text-background/80">
        <LuBadgeCheck className="size-4 text-primary" aria-hidden="true" />
        Free file check and digital proof before we print
      </p>
    </div>
  );
}

export function ProductConfigurator({
  productId,
  productName,
  productHref,
  productSlug = null,
  categorySlug = null,
  sinaLiteProductId,
  minQuantity,
  maxQuantity,
  optionGroups,
  initialSelected,
  initialQuantity,
  finishLabel = null,
  productImage = null,
  shippingSurcharge = null,
  designFee = null,
}: ProductConfiguratorProps) {
  const resolvedDesignFee = normalizeDesignFee(designFee);
  const { dispatch } = useCart();
  const { toast } = useToast();
  const [selected, setSelected] = useState<Record<string, number>>(() =>
    seededSelections(optionGroups, initialSelected)
  );
  const [quantity, setQuantity] = useState<number | null>(() =>
    seededQuantity(optionGroups, initialQuantity, minQuantity, maxQuantity)
  );
  const [prices, setPrices] = useState<PricesState>({
    status: "loading",
    tiers: {},
  });
  const [adding, setAdding] = useState(false);
  const [artworkChoice, setArtworkChoice] = useState<ArtworkChoice>("attach");
  const addingRef = useRef(false);
  const designServiceSelected = artworkChoice === "design";
  const selectedDesignFee = designServiceSelected ? resolvedDesignFee : 0;

  const optionIds = useMemo(
    () => currentOptionIds(optionGroups, selected),
    [optionGroups, selected]
  );
  const steps = useMemo(
    () => priceBreakSteps({ optionGroups, minQuantity, maxQuantity }),
    [optionGroups, minQuantity, maxQuantity]
  );

  // Quote every price break for the current option selection so the quantity
  // list can show per-unit prices and honest "Save X%" badges.
  useEffect(() => {
    if (steps.length === 0) {
      setPrices({ status: "ready", tiers: {} });
      return;
    }
    setPrices({ status: "loading", tiers: {} });
    let cancelled = false;
    const timer = setTimeout(async () => {
      const quoted = await requestPrices(
        productId,
        sinaLiteProductId,
        optionIds,
        steps
      );
      if (cancelled) return;
      const tiers: Record<number, TierQuote> = {};
      for (const step of steps) {
        tiers[step] = quoted[step] ?? ON_REQUEST;
      }
      setPrices({ status: "ready", tiers });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [productId, sinaLiteProductId, optionIds, steps]);

  const optionLabels = useMemo(
    () => currentOptionLabels(optionGroups, selected),
    [optionGroups, selected]
  );

  const quote = quoteSummary(prices, quantity);
  const { onRequest, perUnit, disabled } = quote;
  const price =
    quote.price != null ? quote.price + selectedDesignFee : quote.price;

  const summarySpec = [
    quantity != null ? `Qty ${quantity.toLocaleString("en-CA")}` : null,
    finishLabel,
    ...optionLabels,
  ]
    .filter((part): part is string => Boolean(part))
    .join(" · ");

  function selectOption(group: string, optionId: number) {
    setSelected((current) => ({ ...current, [group]: optionId }));
  }

  function addToCart() {
    if (addingRef.current) return;
    const tier = quantity != null ? prices.tiers[quantity] : undefined;
    if (quantity == null || tier == null || tier.price == null) {
      toast({
        variant: "destructive",
        title: "Could not add to cart",
        description:
          "This item's price is unavailable right now. Please try again.",
      });
      return;
    }
    addingRef.current = true;
    setAdding(true);
    const qty = quantity;
    const linePrice = tier.price;
    const currency = tier.currency ?? "CAD";
    const quotedAt = tier.quotedAt ?? new Date().toISOString();
    const slug =
      productSlug ?? productHref.split("/").filter(Boolean).pop() ?? null;
    window.setTimeout(() => {
      dispatch({
        type: "add",
        line: {
          id: newLineId(),
          productId,
          productName,
          productHref,
          variantId: sinaLiteProductId,
          variantName: finishLabel ?? "",
          optionIds,
          optionLabels,
          options: { ...selected },
          categorySlug,
          shippingSurcharge: shippingSurcharge ?? 0,
          quantity: qty,
          price: linePrice,
          currency,
          quotedAt,
          quotedQuantity: qty,
          quantitySteps: steps,
          image: productImage,
          turnaroundLabel: currentTurnaroundLabel(optionGroups, selected),
          designService: designServiceSelected,
          designFee: designServiceSelected ? resolvedDesignFee : null,
        },
      });
      captureEvent(
        FUNNEL_EVENTS.addToCart,
        buildAddToCartProps({
          productId,
          productSlug: slug,
          productName,
          category: categorySlug,
          quantity: qty,
          linePrice,
          currency,
          optionCount: optionIds.length,
        })
      );
      toast({
        variant: "success",
        title: "Added to cart",
        description: `${productName} × ${qty.toLocaleString("en-CA")}`,
        action: (
          <ToastAction asChild altText="View cart">
            <Link href="/cart">View cart</Link>
          </ToastAction>
        ),
      });
      setAdding(false);
      addingRef.current = false;
    }, 0);
  }

  const stepItems = configuratorSteps(optionGroups, finishLabel);

  return (
    <div className="flex flex-col gap-7">
      {stepItems.map((item, index) => {
        const number = index + 1;
        if (item.kind === "size") {
          return (
            <Step
              key="size"
              number={number}
              title={item.group.label ?? STEP_TITLES.size}
            >
              <OptionCards
                group={item.group}
                selectedId={selected[item.group.group]}
                onSelect={(optionId) =>
                  selectOption(item.group.group, optionId)
                }
              />
            </Step>
          );
        }
        if (item.kind === "finish") {
          return (
            <FinishStep
              key="finish"
              number={number}
              finishLabel={item.finishLabel}
              groups={item.groups}
              selected={selected}
              onSelect={selectOption}
            />
          );
        }
        if (item.kind === "sides") {
          return (
            <Step key="sides" number={number} title={STEP_TITLES.sides}>
              <OptionCards
                group={item.group}
                selectedId={selected[item.group.group]}
                onSelect={(optionId) =>
                  selectOption(item.group.group, optionId)
                }
              />
            </Step>
          );
        }
        if (item.kind === "quantity") {
          return (
            <QuantityStep
              key="quantity"
              number={number}
              steps={steps}
              quantity={quantity}
              tiers={prices.tiers}
              onSelect={setQuantity}
            />
          );
        }
        if (item.kind === "turnaround") {
          return (
            <Step
              key="turnaround"
              number={number}
              title={item.group.label ?? STEP_TITLES.turnaround}
            >
              <OptionCards
                group={item.group}
                selectedId={selected[item.group.group]}
                onSelect={(optionId) =>
                  selectOption(item.group.group, optionId)
                }
              />
            </Step>
          );
        }
        return (
          <ArtworkStep
            key="artwork"
            number={number}
            value={artworkChoice}
            designFee={resolvedDesignFee}
            onChange={setArtworkChoice}
          />
        );
      })}

      <PricePanel
        summarySpec={summarySpec}
        status={prices.status}
        price={price}
        designFee={price != null ? selectedDesignFee : 0}
        onRequest={onRequest}
        perUnit={perUnit}
        disabled={disabled}
        adding={adding}
        onAddToCart={addToCart}
      />

      <p className="text-sm text-muted-foreground">
        Price excludes shipping and tax. Production time begins after artwork
        approval.
      </p>

      {/* Mobile fixed bottom price bar. */}
      <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-4 border-t bg-background/95 px-4 py-3 backdrop-blur lg:hidden">
        <div className="flex flex-col">
          <span className="text-xs text-muted-foreground">Your price</span>
          <span className="text-xl font-bold tabular-nums">
            {prices.status === "loading"
              ? "Updating…"
              : price != null
                ? formatMoney(price)
                : "On request"}
          </span>
        </div>
        <button
          type="button"
          data-testid="add-to-cart-mobile"
          disabled={disabled || adding}
          aria-busy={adding || undefined}
          onClick={addToCart}
          className="flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-5 font-bold text-primary-foreground disabled:pointer-events-none disabled:opacity-50"
        >
          {adding ? (
            <Spinner className="size-4" />
          ) : (
            <LuShoppingCart className="size-4" aria-hidden="true" />
          )}
          {adding ? "Adding…" : "Add to cart"}
        </button>
      </div>
    </div>
  );
}
