"use client";

import { Button } from "@/components/ui";
import { cartTotal, lineTotal, type CartLine } from "@/lib/cart";
import Link from "next/link";
import { useEffect, useState } from "react";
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
            unitPrice: quote.price,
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
      unitPrice: quote.price,
      currency: quote.currency,
      quotedAt: quote.quotedAt,
    });
    setUpdating(false);
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {steps.map((step) => (
        <button
          key={step}
          type="button"
          aria-label={`Quantity ${step}`}
          aria-pressed={line.quantity === step}
          disabled={updating}
          onClick={() => selectQuantity(step)}
          className={
            line.quantity === step
              ? "rounded-md border border-primary bg-primary px-3 py-1 text-sm font-medium text-primary-foreground"
              : "rounded-md border border-input bg-background px-3 py-1 text-sm font-medium hover:bg-accent disabled:opacity-50"
          }
        >
          {step}
        </button>
      ))}
      {updating && (
        <span className="text-sm text-muted-foreground">Updating price…</span>
      )}
      {failed && (
        <span className="text-sm text-destructive">Could not update price</span>
      )}
    </div>
  );
}

export function CartView() {
  const { state, dispatch } = useCart();
  const lines = state.lines;
  const subtotal = cartTotal(state);

  if (lines.length === 0) {
    return (
      <div className="rounded-lg border p-8 text-center">
        <h2 className="text-xl font-bold text-secondary-foreground">
          Your cart is empty
        </h2>
        <p className="mt-2 text-muted-foreground">
          Configure a print product to see your live price and add it here.
        </p>
        <Button asChild className="mt-4">
          <Link href="/print-products">Browse print products</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="grid gap-6">
      <ul className="grid gap-4">
        {lines.map((line) => (
          <li
            key={line.id}
            className="rounded-lg border p-4 sm:p-5"
            data-testid="cart-line"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-bold text-secondary-foreground">
                  <Link className="hover:text-primary" href={line.productHref}>
                    {line.productName}
                  </Link>
                </h2>
                <p className="text-sm text-muted-foreground">
                  {line.variantName}
                </p>
                {line.optionLabels.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {line.optionLabels.join(" · ")}
                  </p>
                )}
              </div>
              <button
                type="button"
                className="text-sm font-medium text-destructive underline-offset-4 hover:underline"
                onClick={() => dispatch({ type: "remove", id: line.id })}
              >
                Remove
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
              <QuantityPicker line={line} />
              <div className="text-sm">
                <span className="text-muted-foreground">Unit price: </span>
                <span className="font-medium">
                  ${line.unitPrice.toFixed(2)} {line.currency}
                </span>
              </div>
              <div className="text-sm">
                <span className="text-muted-foreground">Line total: </span>
                <span className="font-semibold">
                  ${lineTotal(line).toFixed(2)} {line.currency}
                </span>
              </div>
            </div>

            <ArtworkUpload lineId={line.id} categorySlug={line.categorySlug} />
          </li>
        ))}
      </ul>

      <div className="rounded-lg border p-4 sm:p-5">
        <div className="flex items-center justify-between">
          <span className="text-lg font-semibold text-secondary-foreground">
            Subtotal
          </span>
          <span className="text-lg font-bold" data-testid="cart-subtotal">
            ${subtotal.toFixed(2)} CAD
          </span>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">
          Prices are re-quoted at checkout. HST and shipping are added at
          checkout.
        </p>
        <div className="mt-4 flex items-center gap-3">
          <Button disabled>Checkout</Button>
          <span className="text-sm text-muted-foreground">
            Checkout coming next
          </span>
        </div>
      </div>
    </div>
  );
}
