"use client";

import { buildReorderLines } from "@/actions/reorder";
import { useCart } from "@/components/cart/cart-provider";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { type CartAction, type CartLine, newLineId } from "@/lib/cart";
import { type ReorderLineTemplate, reorderQuoteBody } from "@/lib/reorder";
import { useRouter } from "next/navigation";
import type { Dispatch } from "react";
import { useRef, useState } from "react";
import { LuRotateCcw } from "react-icons/lu";

type FreshQuote = {
  price: number;
  currency: string;
  quotedAt: string;
};

function parseQuote(data: unknown): FreshQuote | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.price !== "number" || !Number.isFinite(record.price)) {
    return null;
  }
  return {
    price: record.price,
    currency: typeof record.currency === "string" ? record.currency : "CAD",
    quotedAt:
      typeof record.quotedAt === "string"
        ? record.quotedAt
        : new Date().toISOString(),
  };
}

async function requestReorderQuote(
  template: ReorderLineTemplate
): Promise<FreshQuote | null> {
  try {
    const response = await fetch("/api/storefront/price", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(reorderQuoteBody(template)),
    });
    if (!response.ok) return null;
    const data: unknown = await response.json().catch(() => null);
    return parseQuote(data);
  } catch {
    return null;
  }
}

function toCartLine(
  template: ReorderLineTemplate,
  quote: FreshQuote
): CartLine {
  return {
    id: newLineId(),
    ...template,
    price: quote.price,
    currency: quote.currency,
    quotedAt: quote.quotedAt,
    quotedQuantity: template.quantity,
  };
}

async function quoteAndAddLines(
  templates: ReorderLineTemplate[],
  dispatch: Dispatch<CartAction>
): Promise<{ added: number; unquoted: number }> {
  const quoted = await Promise.all(
    templates.map(async (template) => ({
      template,
      quote: await requestReorderQuote(template),
    }))
  );
  let added = 0;
  let unquoted = 0;
  for (const { template, quote } of quoted) {
    if (!quote) {
      unquoted += 1;
      continue;
    }
    dispatch({ type: "add", line: toCartLine(template, quote) });
    added += 1;
  }
  return { added, unquoted };
}

function addedMessage(added: number, skipped: number): string {
  if (skipped > 0) {
    return `${added} ${added === 1 ? "item" : "items"} added · ${skipped} unavailable and skipped.`;
  }
  return `${added} ${added === 1 ? "item" : "items"} added to your cart.`;
}

/**
 * "Order again": rebuilds lines server-side from live catalogue records, then
 * re-quotes every line through the public price endpoint before adding it to
 * the existing localStorage cart. Never uses the old order's prices.
 */
export function ReorderButton({ orderNumber }: { orderNumber: string }) {
  const { dispatch, hydrated } = useCart();
  const { toast } = useToast();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function handleReorder() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const result = await buildReorderLines(orderNumber);
      if (!result.ok) {
        toast({
          variant: "destructive",
          title: "Could not order again",
          description: result.error,
        });
        return;
      }
      if (result.lines.length === 0) {
        toast({
          title: "Nothing to order again",
          description:
            result.skipped > 0
              ? "These items are no longer available in the catalogue."
              : "This order has no items to reorder.",
        });
        return;
      }

      const { added, unquoted } = await quoteAndAddLines(
        result.lines,
        dispatch
      );
      if (added === 0) {
        toast({
          variant: "destructive",
          title: "Could not order again",
          description:
            "Current prices are unavailable for these items. Please try again later.",
        });
        return;
      }

      toast({
        title: "Added to cart",
        description: addedMessage(added, result.skipped + unquoted),
      });
      router.push("/cart");
    } catch {
      toast({
        variant: "destructive",
        title: "Could not order again",
        description: "Please try again.",
      });
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <Button
      type="button"
      onClick={handleReorder}
      pending={busy}
      pendingLabel="Adding to cart…"
      disabled={!hydrated}
      data-testid="reorder-button"
    >
      <LuRotateCcw className="size-4" aria-hidden="true" />
      Order again
    </Button>
  );
}
