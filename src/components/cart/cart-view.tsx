"use client";

import { Button } from "@/components/ui";
import { cartTotal, lineTotal } from "@/lib/cart";
import Link from "next/link";
import { ArtworkUpload } from "./artwork-upload";
import { useCart } from "./cart-provider";

function QuantityEditor({
  lineId,
  quantity,
}: {
  lineId: string;
  quantity: number;
}) {
  const { dispatch } = useCart();
  return (
    <div className="inline-flex items-center gap-1">
      <button
        type="button"
        aria-label="Decrease quantity"
        className="h-8 w-8 rounded border border-input text-lg font-bold hover:bg-accent"
        onClick={() => dispatch({ type: "decrementQuantity", id: lineId })}
      >
        −
      </button>
      <input
        type="number"
        min={1}
        value={quantity}
        aria-label="Quantity"
        className="h-8 w-20 rounded border border-input bg-background px-2 text-center text-sm"
        onChange={(event) => {
          const value = Number(event.target.value);
          if (Number.isInteger(value) && value >= 1) {
            dispatch({ type: "setQuantity", id: lineId, quantity: value });
          }
        }}
      />
      <button
        type="button"
        aria-label="Increase quantity"
        className="h-8 w-8 rounded border border-input text-lg font-bold hover:bg-accent"
        onClick={() => dispatch({ type: "incrementQuantity", id: lineId })}
      >
        +
      </button>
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
              <QuantityEditor lineId={line.id} quantity={line.quantity} />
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
