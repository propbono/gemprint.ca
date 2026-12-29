"use client";

import { Spinner } from "@/components/ui/spinner";
import { useToast } from "@/components/ui/use-toast";
import {
  FUNNEL_EVENTS,
  buildCartViewedProps,
  buildCheckoutStartedProps,
} from "@/lib/analytics";
import { captureEvent } from "@/lib/capture";
import {
  type CartLine,
  cartTotal,
  designServiceTotal,
  lineDesignFee,
  lineHasArtwork,
  lineTotal,
} from "@/lib/cart";
import { HST_RATE } from "@/lib/checkout";
import { formatDesignFee } from "@/lib/design-service";
import { roundMoney } from "@/lib/money";
import {
  DEFAULT_PAYMENT_METHODS_SUMMARY,
  NO_ENABLED_PAYMENT_METHODS_COPY,
} from "@/lib/payments/copy";
import { responsiveImage } from "@/lib/responsive-image";
import { PHONE_DISPLAY, PHONE_TEL } from "@/utils/constants";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import {
  LuArrowRight,
  LuBadgeCheck,
  LuChevronDown,
  LuClock,
  LuFileCheck2,
  LuLock,
  LuMapPin,
  LuPencil,
  LuPhone,
  LuSparkles,
  LuTrash2,
} from "react-icons/lu";
import { ArtworkUpload } from "./artwork-upload";
import { useCart } from "./cart-provider";

async function requestQuote(
  productId: number,
  variantId: string,
  optionIds: number[],
  quantity: number
): Promise<{ price: number; currency: string; quotedAt: string } | null> {
  try {
    const response = await fetch("/api/storefront/price", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ productId, variantId, optionIds, quantity }),
    });
    const data = (await response.json()) as {
      price?: number | null;
      currency?: string | null;
      quotedAt?: string | null;
    };
    if (!response.ok || data.price == null) return null;
    return {
      price: data.price,
      currency: data.currency ?? "CAD",
      quotedAt: data.quotedAt ?? new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function editHref(line: CartLine): string {
  const config = JSON.stringify({
    options: line.options ?? {},
    quantity: line.quantity,
  });
  return `${line.productHref}?config=${encodeURIComponent(config)}`;
}

function QuantityPicker({ line }: { line: CartLine }) {
  const { dispatch } = useCart();
  const [updating, setUpdating] = useState(false);
  const [failed, setFailed] = useState(false);

  const steps =
    line.quantitySteps.length > 0 ? line.quantitySteps : [line.quantity];

  useEffect(() => {
    if (line.quantity === line.quotedQuantity) return;
    let cancelled = false;
    setUpdating(true);
    setFailed(false);
    requestQuote(line.productId, line.variantId, line.optionIds, line.quantity)
      .then((quote) => {
        if (cancelled) return;
        if (quote) {
          dispatch({
            type: "requote",
            id: line.id,
            quantity: line.quantity,
            price: quote.price,
            currency: quote.currency,
            quotedAt: quote.quotedAt,
          });
        } else {
          setFailed(true);
        }
        setUpdating(false);
      })
      .catch(() => {
        if (cancelled) return;
        setFailed(true);
        setUpdating(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    line.id,
    line.productId,
    line.variantId,
    line.optionIds,
    line.quantity,
    line.quotedQuantity,
    dispatch,
  ]);

  async function selectQuantity(quantity: number) {
    if (updating || quantity === line.quantity) return;
    setUpdating(true);
    setFailed(false);
    const quote = await requestQuote(
      line.productId,
      line.variantId,
      line.optionIds,
      quantity
    ).catch(() => null);
    if (!quote) {
      setFailed(true);
      setUpdating(false);
      return;
    }
    dispatch({
      type: "requote",
      id: line.id,
      quantity,
      price: quote.price,
      currency: quote.currency,
      quotedAt: quote.quotedAt,
    });
    setUpdating(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative">
        <select
          aria-label={`Quantity for ${line.productName}`}
          value={line.quantity}
          disabled={updating}
          aria-busy={updating || undefined}
          onChange={(event) => selectQuantity(Number(event.target.value))}
          className="h-9 appearance-none rounded-lg border bg-background pl-3 pr-8 font-mono text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
        >
          {steps.map((step) => (
            <option key={step} value={step}>
              {step.toLocaleString("en-CA")}
            </option>
          ))}
        </select>
        <LuChevronDown
          className="pointer-events-none absolute right-2 top-1/2 size-4 -translate-y-1/2 opacity-50"
          aria-hidden="true"
        />
      </div>
      <span className="font-mono text-xs text-muted-foreground">
        {line.price > 0 ? `$${(line.price / line.quantity).toFixed(2)}/ea` : ""}
      </span>
      {updating && (
        <span className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <Spinner className="size-3.5" />
          Updating price…
        </span>
      )}
      {failed && (
        <span className="text-sm text-destructive">Could not update price</span>
      )}
    </div>
  );
}

function CartLineItem({
  line,
  missingArtwork,
}: {
  line: CartLine;
  missingArtwork: boolean;
}) {
  const { dispatch } = useCart();
  const { toast } = useToast();
  const spec = [line.variantName, ...line.optionLabels]
    .filter((part) => part && part.trim().length > 0)
    .join(" · ");

  const artworkLabel =
    line.printFileId != null
      ? `File attached · ${line.printFileName ?? "Artwork file"}`
      : line.artworkEmailRequired === true
        ? "Artwork over 64 MB — email after ordering"
        : line.designService === true
          ? "Artwork by design service"
          : "Artwork not attached yet";

  return (
    <li className="flex gap-5 py-6 first:pt-0" data-testid="cart-line">
      <Link
        prefetch={false}
        href={line.productHref}
        className="relative size-20 shrink-0 overflow-hidden rounded-xl bg-muted ring-1 ring-border sm:size-28"
      >
        {line.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={line.image}
            srcSet={responsiveImage(line.image).srcSet}
            sizes="(min-width: 640px) 112px, 80px"
            alt=""
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-muted-foreground">
            <LuMapPin className="size-5" aria-hidden="true" />
          </span>
        )}
      </Link>

      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <h3 className="font-medium leading-snug">
              <Link
                prefetch={false}
                href={line.productHref}
                className="hover:text-primary"
              >
                {line.productName}
              </Link>
            </h3>
            {spec && (
              <p className="font-mono text-xs text-muted-foreground">{spec}</p>
            )}
          </div>
          <p className="text-right font-bold tabular-nums">
            ${lineTotal(line).toFixed(2)}
          </p>
        </div>

        <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <li className="flex items-center gap-1.5">
            <LuClock className="size-3.5 text-foreground" aria-hidden="true" />
            {line.turnaroundLabel ?? "Production time after approval"}
          </li>
          <li className="flex items-center gap-1.5">
            <LuFileCheck2
              className="size-3.5 text-foreground"
              aria-hidden="true"
            />
            {artworkLabel}
          </li>
          {missingArtwork && (
            <li
              data-testid="cart-line-artwork-required"
              className="flex items-center gap-1.5 font-medium text-destructive"
            >
              Attach artwork to every item before checkout
            </li>
          )}
          {line.designService === true && (
            <li
              data-testid="cart-line-design-service"
              className="flex items-center gap-1.5 text-foreground"
            >
              <LuSparkles className="size-3.5" aria-hidden="true" />+ design
              service {formatDesignFee(lineDesignFee(line))}
            </li>
          )}
        </ul>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <QuantityPicker line={line} />
          <div className="flex items-center gap-1">
            <Link
              prefetch={false}
              href={editHref(line)}
              className="flex items-center gap-1.5 px-2 py-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <LuPencil className="size-3.5" aria-hidden="true" />
              Edit
            </Link>
            <button
              type="button"
              className="flex items-center gap-1.5 px-2 py-1 text-sm text-muted-foreground hover:text-foreground"
              onClick={() => {
                dispatch({ type: "remove", id: line.id });
                toast({
                  title: "Removed from cart",
                  description: line.productName,
                });
              }}
            >
              <LuTrash2 className="size-3.5" aria-hidden="true" />
              Remove
            </button>
          </div>
        </div>

        <ArtworkUpload lineId={line.id} categorySlug={line.categorySlug} />
      </div>
    </li>
  );
}

export function CartView({
  paymentMethodsSummary = DEFAULT_PAYMENT_METHODS_SUMMARY,
}: {
  /** Enabled-rail summary computed server-side, e.g. "card via Stripe, PayPal, or Interac e-Transfer"; `null` when no rail is enabled. */
  paymentMethodsSummary?: string | null;
} = {}) {
  const { state, hydrated } = useCart();
  const lines = state.lines;
  const missingArtwork = lines.some((line) => !lineHasArtwork(line));
  // `subtotal` is the taxable base: print lines plus any design-service fees.
  const subtotal = cartTotal(state);
  const designTotal = designServiceTotal(state);
  const itemsSubtotal = roundMoney(subtotal - designTotal);
  const hst = roundMoney(subtotal * HST_RATE);
  const total = roundMoney(subtotal + hst);
  const viewedRef = useRef(false);

  // Fire once per cart page view, after the cart has hydrated from localStorage
  // so line_count/subtotal are the real values (not the SSR empty cart).
  useEffect(() => {
    if (!hydrated || viewedRef.current) return;
    viewedRef.current = true;
    captureEvent(
      FUNNEL_EVENTS.cartViewed,
      buildCartViewedProps({
        lineCount: lines.length,
        subtotal: cartTotal({ lines }),
      })
    );
  }, [hydrated, lines]);

  function trackCheckoutStarted() {
    captureEvent(
      FUNNEL_EVENTS.checkoutStarted,
      buildCheckoutStartedProps({
        lineCount: lines.length,
        subtotal: cartTotal({ lines }),
      })
    );
  }

  if (lines.length === 0) {
    return (
      <div className="rounded-2xl border p-10 text-center">
        <h2 className="text-xl font-bold text-foreground">
          Your cart is empty
        </h2>
        <p className="mt-2 text-muted-foreground">
          Configure a print product to see your live price and add it here.
        </p>
        <Link
          prefetch={false}
          href="/print-products"
          className="mt-5 inline-flex h-11 items-center justify-center rounded-lg bg-primary px-6 text-base font-bold text-primary-foreground hover:bg-primary/90"
        >
          Browse print products
        </Link>
      </div>
    );
  }

  return (
    <div className="grid gap-14 lg:grid-cols-[1fr_24rem]">
      <section className="flex flex-col gap-6">
        <ul className="flex flex-col divide-y">
          {lines.map((line) => (
            <CartLineItem
              key={line.id}
              line={line}
              missingArtwork={!lineHasArtwork(line)}
            />
          ))}
        </ul>

        <div className="flex flex-col gap-4 rounded-2xl bg-muted p-5 sm:flex-row sm:items-center">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary">
            <LuBadgeCheck
              className="size-5 text-primary-foreground"
              aria-hidden="true"
            />
          </span>
          <p className="flex-1 text-sm leading-relaxed">
            <span className="font-medium">
              Every order is checked by a real person.
            </span>{" "}
            <span className="text-muted-foreground">
              We&apos;ll email a digital proof before printing — nothing goes to
              press until you approve it.
            </span>
          </p>
        </div>

        <Link
          prefetch={false}
          href="/print-products"
          className="w-fit text-sm font-medium underline decoration-primary decoration-2 underline-offset-4"
        >
          Continue shopping
        </Link>
      </section>

      <aside className="lg:sticky lg:top-32 lg:self-start">
        <div className="flex flex-col gap-5 rounded-2xl bg-card p-6 ring-1 ring-border">
          <h2 className="text-lg font-bold">Order summary</h2>
          <dl className="flex flex-col gap-2.5 text-sm">
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd className="font-medium tabular-nums">
                ${itemsSubtotal.toFixed(2)}
              </dd>
            </div>
            {designTotal > 0 && (
              <div
                data-testid="summary-design-service"
                className="flex items-baseline justify-between gap-4"
              >
                <dt className="text-muted-foreground">Design service</dt>
                <dd className="font-medium tabular-nums">
                  ${designTotal.toFixed(2)}
                </dd>
              </div>
            )}
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Delivery</dt>
              <dd className="text-right text-muted-foreground">
                Free pickup · ship at checkout
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-4">
              <dt className="text-muted-foreground">Estimated HST (13%)</dt>
              <dd className="font-medium tabular-nums">${hst.toFixed(2)}</dd>
            </div>
            <div className="my-1.5 border-t" />
            <div className="flex items-baseline justify-between gap-4">
              <dt className="font-medium">Estimated total</dt>
              <dd className="flex items-baseline gap-1.5">
                <span className="font-mono text-xs text-muted-foreground">
                  CAD
                </span>
                <span className="text-2xl font-bold tracking-tight tabular-nums">
                  ${total.toFixed(2)}
                </span>
              </dd>
            </div>
          </dl>
          {missingArtwork ? (
            <>
              <button
                type="button"
                disabled
                aria-disabled="true"
                aria-label="Checkout"
                aria-describedby="checkout-artwork-requirement"
                data-testid="checkout-blocked"
                className="flex h-12 cursor-not-allowed items-center justify-center gap-2 rounded-lg bg-primary text-base font-bold text-primary-foreground opacity-50"
              >
                <LuLock className="size-4" aria-hidden="true" />
                Secure checkout
                <LuArrowRight className="size-4" aria-hidden="true" />
              </button>
              <p
                id="checkout-artwork-requirement"
                role="alert"
                className="text-center text-sm font-medium text-destructive"
              >
                Attach artwork to every item before checkout.
              </p>
            </>
          ) : (
            <Link
              prefetch={false}
              href="/checkout"
              aria-label="Checkout"
              onClick={trackCheckoutStarted}
              className="flex h-12 items-center justify-center gap-2 rounded-lg bg-primary text-base font-bold text-primary-foreground hover:bg-primary/90"
            >
              <LuLock className="size-4" aria-hidden="true" />
              Secure checkout
              <LuArrowRight className="size-4" aria-hidden="true" />
            </Link>
          )}
          <p className="text-center text-xs text-muted-foreground">
            {paymentMethodsSummary
              ? `Pay by ${paymentMethodsSummary}`
              : NO_ENABLED_PAYMENT_METHODS_COPY}
          </p>
        </div>

        <ul className="mt-4 flex flex-col gap-3 px-1 text-sm text-muted-foreground">
          <li className="flex items-center gap-2">
            <LuMapPin className="size-4 text-foreground" aria-hidden="true" />
            Free pickup from our Toronto shop
          </li>
          <li className="flex items-center gap-2">
            <LuPhone className="size-4 text-foreground" aria-hidden="true" />
            Questions?{" "}
            <a
              href={`tel:${PHONE_TEL}`}
              className="font-medium text-foreground hover:underline"
            >
              {PHONE_DISPLAY}
            </a>
          </li>
        </ul>
      </aside>
    </div>
  );
}
